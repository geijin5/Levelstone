import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { UserError } from "@/lib/services/lists";
import { EmailFailed, sendAuthEmail } from "@/lib/email/send";
import type { AuthTemplate } from "@/lib/email/templates";
import type { Transport } from "@/lib/email/transport";
import { hashPassword, verifyPassword, PASSWORD_MAX, PASSWORD_MIN } from "./password";
import { hashToken, looksLikeToken, newToken } from "./tokens";
import { hit, LIMITS } from "./rate-limit";
import { IDLE_CHOICES, IDLE_GRACE_SECONDS, IDLE_TOUCH_SECONDS } from "./idle";
import { removeFile } from "@/lib/storage/files";
import { plaid, type PlaidApi } from "@/lib/banking/plaid";
import { tokensOf } from "@/lib/services/bank-connections";
import { squareTokensOf } from "@/lib/services/square-feed";
import { square } from "@/lib/banking/square";

/**
 * Accounts and sessions. Every function takes the owner connection (these tables have no RLS
 * policies for users) and is called only from server actions and route handlers.
 *
 * Rules kept throughout:
 * - responses never reveal whether an email has an account (sign up, magic link and reset all say
 *   "check your email"; sign-in failures are one generic message);
 * - one-time tokens are stored hashed, expire, and are consumed with a single UPDATE;
 * - a password reset or change signs out every other session.
 */

export type AuthCtx = {
  db: Db;
  appUrl: string;
  ip: string;
  transport?: Transport; // tests inject one; otherwise from env
};

export const SESSION_DAYS = 30;
const TTL = { verify_email: 24 * 3600, sign_in: 15 * 60, reset_password: 30 * 60 } as const;
type Purpose = keyof typeof TTL;

export const emailSchema = z.string().trim().toLowerCase().max(254).email("Enter a valid email address");
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`)
  .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters`)
  .refine((p) => p.trim().length >= PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`);

export type SessionUser = { id: string; email: string; sessionId: string; /** 0: never */ idleMinutes: number };

type UserRow = { id: string; email: string; password_hash: string | null; email_verified_at: Date | null };

async function findUser(db: Queryable, email: string): Promise<UserRow | null> {
  const r = await db.query<UserRow>(`select id, email, password_hash, email_verified_at from app_auth.users where email = $1`, [email]);
  return r.rows[0] ?? null;
}

async function issueToken(db: Queryable, userId: string, purpose: Purpose): Promise<string> {
  // one live link per purpose: asking again cancels the old one
  await db.query(`delete from app_auth.tokens where user_id = $1 and purpose = $2`, [userId, purpose]);
  const token = newToken();
  await db.query(
    `insert into app_auth.tokens (id, user_id, purpose, expires_at) values ($1, $2, $3, now() + make_interval(secs => $4))`,
    [hashToken(token), userId, purpose, TTL[purpose]],
  );
  return token;
}

/** single use: the UPDATE succeeds once, for an unexpired, unused token of this purpose */
async function consumeToken(db: Queryable, token: string, purpose: Purpose): Promise<string | null> {
  if (!looksLikeToken(token)) return null;
  const r = await db.query<{ user_id: string }>(
    `update app_auth.tokens set used_at = now()
      where id = $1 and purpose = $2 and used_at is null and expires_at > now()
      returning user_id`,
    [hashToken(token), purpose],
  );
  return r.rows[0]?.user_id ?? null;
}

async function mail(ctx: AuthCtx, userId: string | null, to: string, template: AuthTemplate, vars: { url?: string; resetUrl?: string }) {
  await hit(ctx.db, LIMITS.emailPerAddress(to));
  await hit(ctx.db, LIMITS.emailPerIp(ctx.ip));
  try {
    await sendAuthEmail(ctx.db, { userId, to, template, vars }, ctx.transport);
  } catch (e) {
    if (e instanceof EmailFailed) throw new UserError("We couldn't send the email just now. Try again in a minute.");
    throw e;
  }
}

const link = (ctx: AuthCtx, path: string, token: string) => `${ctx.appUrl}${path}?token=${encodeURIComponent(token)}`;

// ---------------------------------------------------------------------------------------------
// sign up and email verification

/**
 * SIGNUPS=invite-only (self-hosting): only the very first account, people with an open
 * invitation, and SIGNUP_ALLOWED_EMAILS (addresses, or @domain) can make an account.
 * Unset or "open": anyone can, as on the hosted service.
 */
export async function signUpAllowed(db: Queryable, email: string): Promise<boolean> {
  if ((process.env.SIGNUPS ?? "open").trim().toLowerCase() !== "invite-only") return true;
  const e = email.toLowerCase();
  const allow = (process.env.SIGNUP_ALLOWED_EMAILS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (allow.some((a) => (a.startsWith("@") ? e.endsWith(a) : e === a))) return true;
  const r = await db.query<{ first: boolean; invited: boolean }>(
    `select not exists (select 1 from app_auth.users) as first,
            exists (select 1 from invitations where lower(email) = $1 and accepted_at is null and expires_at > now()) as invited`, [e],
  );
  return r.rows[0].first || r.rows[0].invited;
}

export async function signUp(ctx: AuthCtx, input: { email: string; password: string }): Promise<void> {
  const email = emailSchema.parse(input.email);
  const password = passwordSchema.parse(input.password);
  await hit(ctx.db, LIMITS.signUpPerIp(ctx.ip));
  const existing = await findUser(ctx.db, email);
  if (!existing && !(await signUpAllowed(ctx.db, email))) {
    throw new UserError("New accounts on this server are by invitation. Ask the owner to invite you from Settings, Users, then sign up with that email.", "email");
  }
  if (existing?.email_verified_at) {
    // tell the owner, not the person at the keyboard
    const signIn = await issueToken(ctx.db, existing.id, "sign_in");
    await mail(ctx, existing.id, email, "account_exists", { url: link(ctx, "/auth/confirm", signIn) + "&kind=sign_in", resetUrl: `${ctx.appUrl}/forgot-password` });
    return;
  }
  // a never-verified account keeps its first password: only the inbox owner can finish signing up
  const userId = existing?.id ?? (await ctx.db.query<{ id: string }>(
    `insert into app_auth.users (email, password_hash) values ($1, $2) on conflict (email) do update set updated_at = now() returning id`,
    [email, await hashPassword(password)],
  )).rows[0].id;
  const token = await issueToken(ctx.db, userId, "verify_email");
  await mail(ctx, userId, email, "verify_email", { url: link(ctx, "/auth/confirm", token) + "&kind=verify_email" });
}

/** verify-email and sign-in links both end here; either one proves the inbox, so both verify */
export async function confirmEmailLink(ctx: Pick<AuthCtx, "db">, token: string, kind: "verify_email" | "sign_in"): Promise<string | null> {
  const userId = await consumeToken(ctx.db, token, kind);
  if (!userId) return null;
  await ctx.db.query(`update app_auth.users set email_verified_at = coalesce(email_verified_at, now()), updated_at = now() where id = $1`, [userId]);
  return userId;
}

// ---------------------------------------------------------------------------------------------
// sign in

export type SignInResult = { ok: true; userId: string } | { ok: false; reason: "invalid" | "unverified" };

export async function signInWithPassword(ctx: AuthCtx, input: { email: string; password: string }): Promise<SignInResult> {
  const parsed = emailSchema.safeParse(input.email);
  const email = parsed.success ? parsed.data : "";
  await hit(ctx.db, LIMITS.signInPerIp(ctx.ip));
  if (email) await hit(ctx.db, LIMITS.signInPerEmail(email));
  const user = email ? await findUser(ctx.db, email) : null;
  const ok = await verifyPassword(String(input.password ?? "").slice(0, PASSWORD_MAX), user?.password_hash);
  if (!user || !ok) return { ok: false, reason: "invalid" };
  if (!user.email_verified_at) {
    const token = await issueToken(ctx.db, user.id, "verify_email");
    await mail(ctx, user.id, email, "verify_email", { url: link(ctx, "/auth/confirm", token) + "&kind=verify_email" });
    return { ok: false, reason: "unverified" };
  }
  return { ok: true, userId: user.id };
}

export async function requestSignInLink(ctx: AuthCtx, input: { email: string }): Promise<void> {
  const email = emailSchema.parse(input.email);
  const user = await findUser(ctx.db, email);
  if (!user) {
    await hit(ctx.db, LIMITS.emailPerIp(ctx.ip)); // same rate limit either way
    return;
  }
  const token = await issueToken(ctx.db, user.id, "sign_in");
  await mail(ctx, user.id, email, "sign_in", { url: link(ctx, "/auth/confirm", token) + "&kind=sign_in" });
}

// ---------------------------------------------------------------------------------------------
// passwords

export async function requestPasswordReset(ctx: AuthCtx, input: { email: string }): Promise<void> {
  const email = emailSchema.parse(input.email);
  const user = await findUser(ctx.db, email);
  if (!user) {
    await hit(ctx.db, LIMITS.emailPerIp(ctx.ip));
    return;
  }
  const token = await issueToken(ctx.db, user.id, "reset_password");
  await mail(ctx, user.id, email, "reset_password", { url: link(ctx, "/reset-password", token) });
}

/** returns the user id to sign in, or null if the link is used up or expired */
export async function resetPassword(ctx: AuthCtx, token: string, newPassword: string): Promise<string | null> {
  const password = passwordSchema.parse(newPassword);
  const hash = await hashPassword(password);
  const userId = await ctx.db.transaction(async (tx) => {
    const id = await consumeToken(tx, token, "reset_password");
    if (!id) return null;
    await tx.query(
      `update app_auth.users set password_hash = $2, password_changed_at = now(), email_verified_at = coalesce(email_verified_at, now()), updated_at = now() where id = $1`,
      [id, hash],
    );
    await tx.query(`delete from app_auth.sessions where user_id = $1`, [id]);
    await tx.query(`delete from app_auth.tokens where user_id = $1 and used_at is null`, [id]);
    return id;
  });
  if (userId) await notifyPasswordChanged(ctx, userId);
  return userId;
}

export async function changePassword(ctx: AuthCtx, user: SessionUser, current: string, next: string): Promise<void> {
  await hit(ctx.db, LIMITS.passwordCheckPerUser(user.id));
  const row = (await ctx.db.query<{ password_hash: string | null }>(`select password_hash from app_auth.users where id = $1`, [user.id])).rows[0];
  if (!(await verifyPassword(current, row?.password_hash))) throw new UserError("Your current password isn't right", "current");
  const password = passwordSchema.parse(next);
  await ctx.db.query(`update app_auth.users set password_hash = $2, password_changed_at = now(), updated_at = now() where id = $1`, [user.id, await hashPassword(password)]);
  await ctx.db.query(`delete from app_auth.sessions where user_id = $1 and id <> $2`, [user.id, user.sessionId]);
  await notifyPasswordChanged(ctx, user.id);
}

async function notifyPasswordChanged(ctx: AuthCtx, userId: string) {
  const email = (await ctx.db.query<{ email: string }>(`select email from app_auth.users where id = $1`, [userId])).rows[0]?.email;
  if (!email) return;
  // a notice, not part of the change: if it can't be sent, the change still stands
  await sendAuthEmail(ctx.db, { userId, to: email, template: "password_changed", vars: { url: `${ctx.appUrl}/forgot-password` } }, ctx.transport).catch(() => {});
}

// ---------------------------------------------------------------------------------------------
// sessions: the cookie holds a random token; the table holds its hash

export async function createSession(db: Queryable, userId: string, userAgent?: string | null): Promise<string> {
  const token = newToken();
  await db.query(
    `insert into app_auth.sessions (id, user_id, user_agent, expires_at) values ($1, $2, $3, now() + make_interval(days => $4))`,
    [hashToken(token), userId, userAgent?.slice(0, 300) ?? null, SESSION_DAYS],
  );
  return token;
}

/** SQL: session `s` of user `u` has been unused for longer than that user allows */
const IDLE_OUT = `(u.idle_minutes > 0 and s.last_seen_at < now() - make_interval(mins => u.idle_minutes, secs => ${IDLE_GRACE_SECONDS}))`;

export async function sessionUser(db: Queryable, token: string | undefined): Promise<SessionUser | null> {
  if (!token || !looksLikeToken(token)) return null;
  const id = hashToken(token);
  const r = await db.query<{ id: string; email: string; idle_minutes: number }>(
    `select u.id, u.email, u.idle_minutes from app_auth.sessions s join app_auth.users u on u.id = s.user_id
      where s.id = $1 and s.expires_at > now() and u.email_verified_at is not null and not ${IDLE_OUT}`,
    [id],
  );
  const u = r.rows[0];
  if (!u) return null;
  // last_seen at most every half minute, so reads stay cheap
  await db.query(`update app_auth.sessions set last_seen_at = now() where id = $1 and last_seen_at < now() - make_interval(secs => $2)`, [id, IDLE_TOUCH_SECONDS]);
  return { id: u.id, email: u.email, sessionId: id, idleMinutes: u.idle_minutes };
}

/** how long this person's sessions may sit unused; 0 is never */
export async function setIdleMinutes(db: Db, userId: string, minutes: number): Promise<void> {
  if (!IDLE_CHOICES.some((c) => c.minutes === minutes)) throw new UserError("Pick one of the times in the list", "minutes");
  // sessions already timed out must stay that way: a longer limit would otherwise bring them back
  await db.query(`delete from app_auth.sessions s using app_auth.users u where u.id = s.user_id and u.id = $1 and ${IDLE_OUT}`, [userId]);
  await db.query(`update app_auth.users set idle_minutes = $2, updated_at = now() where id = $1`, [userId, minutes]);
}

export const endSession = (db: Queryable, sessionId: string) => db.query(`delete from app_auth.sessions where id = $1`, [sessionId]);
export const endAllSessions = (db: Queryable, userId: string) => db.query(`delete from app_auth.sessions where user_id = $1`, [userId]);

// ---------------------------------------------------------------------------------------------
// account deletion: actually deletes

export type DeletionPlan = { erase: { id: string; name: string }[]; leave: { id: string; name: string }[]; blocked: { id: string; name: string }[] };

/** what deleting this account would do to each company the user belongs to */
export async function deletionPlan(db: Queryable, userId: string): Promise<DeletionPlan> {
  const r = await db.query<{ id: string; name: string; role: string; others: number; other_admins: number }>(
    `select c.id, c.name, m.role,
            (select count(*) from company_members o where o.company_id = c.id and o.status = 'active' and o.user_id <> $1)::int as others,
            (select count(*) from company_members o where o.company_id = c.id and o.status = 'active' and o.user_id <> $1 and o.role = 'admin')::int as other_admins
       from company_members m join companies c on c.id = m.company_id
      where m.user_id = $1 and m.status = 'active'
      order by c.name`,
    [userId],
  );
  const plan: DeletionPlan = { erase: [], leave: [], blocked: [] };
  for (const c of r.rows) {
    if (c.others === 0) plan.erase.push({ id: c.id, name: c.name });
    else if (c.role === "admin" && c.other_admins === 0) plan.blocked.push({ id: c.id, name: c.name });
    else plan.leave.push({ id: c.id, name: c.name });
  }
  return plan;
}

/**
 * Deletes the account. Books only this user can reach are erased with it (every row, including
 * their audit trail and closed periods); shared books stay with the other members.
 * Refuses if the user is the last admin of a shared company.
 */
export async function deleteAccount(ctx: AuthCtx, user: SessionUser, password: string, bank: Pick<PlaidApi, "removeItem"> = plaid): Promise<void> {
  await hit(ctx.db, LIMITS.passwordCheckPerUser(user.id));
  const row = (await ctx.db.query<{ password_hash: string | null }>(`select password_hash from app_auth.users where id = $1`, [user.id])).rows[0];
  if (!(await verifyPassword(password, row?.password_hash))) throw new UserError("That password isn't right", "password");
  const plan = await deletionPlan(ctx.db, user.id);
  if (plan.blocked.length) {
    throw new UserError(`You're the only admin of ${plan.blocked.map((c) => c.name).join(", ")}. Make someone else an admin there first.`);
  }
  let files: string[] = [];
  let bankTokens: string[] = [], squareTokens: string[] = [];
  await ctx.db.transaction(async (tx) => {
    // the uploaded files live outside the database, so the cascade can't reach them: note their
    // paths in this same snapshot, and remove them once the rows are gone for good (BUG-036)
    if (plan.erase.length) {
      files = (await tx.query<{ storage_path: string }>(
        `select storage_path from attachments where company_id = any($1::uuid[])
         union all select logo_path from companies where id = any($1::uuid[]) and logo_path is not null`,
        [plan.erase.map((c) => c.id)],
      )).rows.map((r) => r.storage_path);
      // the same for bank connections: Plaid keeps reading the bank until the item is removed there
      bankTokens = await tokensOf(tx, plan.erase.map((c) => c.id));
      squareTokens = await squareTokensOf(tx, plan.erase.map((c) => c.id));
    }
    for (const c of plan.erase) {
      // let the cascade through the ledger's guards, for this company only, for this DB transaction only
      await tx.query(
        `select set_config('app.erasing_company', $1, true), set_config('app.closing_override', 'on', true), set_config('app.allow_reconciled_edit', 'on', true)`,
        [c.id],
      );
      await tx.query(`delete from companies where id = $1`, [c.id]);
    }
    await tx.query(`select set_config('app.erasing_company', '', true), set_config('app.closing_override', '', true), set_config('app.allow_reconciled_edit', '', true)`);
    // leaving shared books is an audited membership change, made before the user row goes
    await tx.query(`delete from company_members where user_id = $1`, [user.id]);
    await tx.query(`delete from app_auth.users where id = $1`, [user.id]);
  });
  const failed = (await Promise.all(files.map((f) => removeFile(f).then(() => 0, () => 1)))).reduce<number>((n, x) => n + x, 0);
  if (failed) console.error(`account deletion: ${failed} of ${files.length} files could not be removed from storage`);
  const unlinked = (await Promise.all(bankTokens.map((t) => bank.removeItem(t).then(() => 0, () => 1)))).reduce<number>((n, x) => n + x, 0);
  if (unlinked) console.error(`account deletion: ${unlinked} of ${bankTokens.length} bank connections could not be removed at Plaid`);
  await Promise.all(squareTokens.map((t) => square.revoke(t).catch(() => console.error("account deletion: a Square connection could not be revoked"))));
  await sendAuthEmail(ctx.db, { userId: null, to: user.email, template: "account_deleted", vars: {} }, ctx.transport).catch(() => {});
}

// ---------------------------------------------------------------------------------------------
// housekeeping (daily cron)

export async function cleanupAuth(db: Queryable) {
  const q = async (sql: string) => (await db.query<{ n: number }>(`with d as (${sql} returning 1) select count(*)::int as n from d`)).rows[0].n;
  return {
    sessions: await q(`delete from app_auth.sessions s using app_auth.users u where u.id = s.user_id and (s.expires_at < now() or ${IDLE_OUT})`),
    tokens: await q(`delete from app_auth.tokens where expires_at < now() - interval '1 day'`),
    rateLimits: await q(`delete from app_auth.rate_limits where window_start < now() - interval '1 day'`),
    webhookEvents: await q(`delete from webhook_events where processed_at is not null and received_at < now() - interval '90 days'`),
  };
}
