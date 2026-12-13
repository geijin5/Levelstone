import { randomInt } from "node:crypto";
import type { Queryable } from "@/lib/db/core";
import { APP_NAME } from "@/lib/brand";
import { canEncrypt, decryptField, encryptField } from "@/lib/crypto/secrets";
import { sendAuthEmail } from "@/lib/email/send";
import { UserError } from "@/lib/services/lists";
import { verifyPassword } from "./password";
import { hit, LIMITS } from "./rate-limit";
import type { AuthCtx, SessionUser } from "./service";
import { hashToken, looksLikeToken, newToken } from "./tokens";
import { matchingStep, newSecret, otpauthUrl } from "./totp";

/**
 * Two-step sign-in. However someone proves the first step (password, emailed link, password reset),
 * they get a ten-minute ticket, not a session; the code turns the ticket into a session.
 *
 * A code works once. Ten backup codes, each good once, are for a lost phone. A device can be trusted
 * for 30 days; changing the password, signing out everywhere or turning this off forgets them all.
 */
export const TICKET_SECONDS = 10 * 60;
export const TRUST_DAYS = 30;
const BACKUP_CODES = 10;

export async function twoStepOn(db: Queryable, userId: string): Promise<boolean> {
  return (await db.query(`select 1 from app_auth.users where id = $1 and totp_enabled_at is not null`, [userId])).rows.length > 0;
}

export async function twoStepStatus(db: Queryable, userId: string): Promise<{ on: boolean; backupLeft: number; available: boolean }> {
  const r = (await db.query<{ is_on: boolean; codes_left: number }>(
    `select totp_enabled_at is not null as is_on, (select count(*)::int from app_auth.backup_codes b where b.user_id = u.id and b.used_at is null) as codes_left
       from app_auth.users u where id = $1`, [userId])).rows[0];
  return { on: !!r?.is_on, backupLeft: r?.codes_left ?? 0, available: canEncrypt() };
}

// codes ---------------------------------------------------------------------------------------

/** no 0/o, 1/l/i, so a code copied onto paper reads back right */
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
const newBackupCode = () => Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? "-" : "") + LETTERS[randomInt(LETTERS.length)]).join("");
const tidy = (code: string) => code.toLowerCase().replace(/[\s-]/g, "");

async function freshBackupCodes(tx: Queryable, userId: string): Promise<string[]> {
  const codes = Array.from({ length: BACKUP_CODES }, newBackupCode);
  await tx.query(`delete from app_auth.backup_codes where user_id = $1`, [userId]);
  await tx.query(`insert into app_auth.backup_codes (user_id, code_hash) select $1, unnest($2::text[])`, [userId, codes.map((c) => hashToken(tidy(c)))]);
  return codes;
}

/** true once per code: the UPDATE both checks and spends it */
async function spendCode(db: Queryable, userId: string, raw: string): Promise<boolean> {
  const code = tidy(raw);
  if (/^\d{6}$/.test(code)) {
    const u = (await db.query<{ totp_secret_enc: string | null }>(`select totp_secret_enc from app_auth.users where id = $1 and totp_enabled_at is not null`, [userId])).rows[0];
    const secret = decryptField(u?.totp_secret_enc ?? null);
    const step = secret ? matchingStep(secret, code) : null;
    if (step == null) return false;
    return (await db.query(`update app_auth.users set totp_last_step = $2 where id = $1 and (totp_last_step is null or totp_last_step < $2) returning 1`, [userId, step])).rows.length > 0;
  }
  if (code.length !== 12) return false;
  return (await db.query(`update app_auth.backup_codes set used_at = now() where user_id = $1 and code_hash = $2 and used_at is null returning 1`, [userId, hashToken(code)])).rows.length > 0;
}

const WRONG = "That code isn’t right. Codes change every 30 seconds and work once, so try the one showing now.";

async function checkPassword(db: Queryable, userId: string, password: string) {
  await hit(db, LIMITS.passwordCheckPerUser(userId));
  const row = (await db.query<{ password_hash: string | null }>(`select password_hash from app_auth.users where id = $1`, [userId])).rows[0];
  if (!(await verifyPassword(password, row?.password_hash))) throw new UserError("That password isn’t right", "password");
}

// signing in ----------------------------------------------------------------------------------

/** the first step is done: a ticket for the second */
export async function issueTicket(db: Queryable, userId: string): Promise<string> {
  const token = newToken();
  await db.query(`insert into app_auth.tokens (id, user_id, purpose, expires_at) values ($1, $2, 'two_step', now() + make_interval(secs => $3))`, [hashToken(token), userId, TICKET_SECONDS]);
  return token;
}

/** who the ticket is for, or null once it's used or too old */
export async function ticketUser(db: Queryable, ticket: string | undefined): Promise<string | null> {
  if (!looksLikeToken(ticket)) return null;
  const r = await db.query<{ user_id: string }>(`select user_id from app_auth.tokens where id = $1 and purpose = 'two_step' and used_at is null and expires_at > now()`, [hashToken(ticket)]);
  return r.rows[0]?.user_id ?? null;
}

/** ticket + code → the user to sign in. Null: the ticket is gone, start again. A wrong code throws. */
export async function finishTwoStep(ctx: Pick<AuthCtx, "db">, ticket: string | undefined, code: string): Promise<string | null> {
  const userId = await ticketUser(ctx.db, ticket);
  if (!userId) return null;
  // counted outside the transaction below, so a wrong guess still counts
  await hit(ctx.db, LIMITS.twoStepPerUser(userId));
  return ctx.db.transaction(async (tx) => {
    // the ticket first, locked: turning two-step off or a password change may have just taken it away
    const t = await tx.query(`update app_auth.tokens set used_at = now() where id = $1 and used_at is null and expires_at > now() returning 1`, [hashToken(ticket!)]);
    if (!t.rows.length) return null;
    if (!(await spendCode(tx, userId, code))) throw new UserError(WRONG, "code"); // rolls the ticket back, to try again
    return userId;
  });
}

export async function trustDevice(db: Queryable, userId: string): Promise<string> {
  const token = newToken();
  await db.query(`insert into app_auth.trusted_devices (id, user_id, expires_at) values ($1, $2, now() + make_interval(days => $3))`, [hashToken(token), userId, TRUST_DAYS]);
  return token;
}

export async function deviceTrusted(db: Queryable, userId: string, token: string | undefined): Promise<boolean> {
  if (!looksLikeToken(token)) return false;
  return (await db.query(`select 1 from app_auth.trusted_devices where id = $1 and user_id = $2 and expires_at > now()`, [hashToken(token), userId])).rows.length > 0;
}

/** every trusted device, and any sign-in still waiting for its code */
export async function forgetDevices(db: Queryable, userId: string) {
  await db.query(`delete from app_auth.trusted_devices where user_id = $1`, [userId]);
  await db.query(`delete from app_auth.tokens where user_id = $1 and purpose = 'two_step'`, [userId]);
}

// turning it on and off -----------------------------------------------------------------------

/** step 1: a new secret to scan. Nothing changes about signing in until a code from it is confirmed. */
export async function startTwoStep(ctx: Pick<AuthCtx, "db">, user: SessionUser, password: string): Promise<{ secret: string; url: string }> {
  if (!canEncrypt()) throw new UserError("The server needs its encryption key first. See Settings, Server setup.");
  await checkPassword(ctx.db, user.id, password);
  const secret = newSecret();
  const r = await ctx.db.query(
    `update app_auth.users set totp_secret_enc = $2, totp_last_step = null, updated_at = now() where id = $1 and totp_enabled_at is null returning 1`, [user.id, encryptField(secret)]);
  if (!r.rows.length) throw new UserError("Two-step sign-in is already on.");
  return { secret, url: otpauthUrl(secret, user.email, APP_NAME) };
}

/** step 2: a code from the app proves it was saved. Returns the backup codes, shown this once. */
export async function confirmTwoStep(ctx: AuthCtx, user: SessionUser, code: string): Promise<string[]> {
  await hit(ctx.db, LIMITS.twoStepPerUser(user.id));
  const codes = await ctx.db.transaction(async (tx) => {
    const u = (await tx.query<{ totp_secret_enc: string | null; is_on: boolean }>(`select totp_secret_enc, totp_enabled_at is not null as is_on from app_auth.users where id = $1 for update`, [user.id])).rows[0];
    if (u?.is_on) throw new UserError("Two-step sign-in is already on.");
    const secret = decryptField(u?.totp_secret_enc ?? null);
    if (!secret) throw new UserError("Start again: the code to scan has gone.");
    const step = matchingStep(secret, tidy(code));
    if (step == null) throw new UserError(WRONG, "code");
    await tx.query(`update app_auth.users set totp_enabled_at = now(), totp_last_step = $2, updated_at = now() where id = $1`, [user.id, step]);
    // every other device signed in with one step: they sign in again, with two
    await tx.query(`delete from app_auth.sessions where user_id = $1 and id <> $2`, [user.id, user.sessionId]);
    await forgetDevices(tx, user.id);
    return freshBackupCodes(tx, user.id);
  });
  await notify(ctx, user, "two_step_on");
  return codes;
}

/** off again: needs the password and a code, so a borrowed computer can't do it */
export async function stopTwoStep(ctx: AuthCtx, user: SessionUser, password: string, code: string): Promise<void> {
  await checkPassword(ctx.db, user.id, password);
  await hit(ctx.db, LIMITS.twoStepPerUser(user.id));
  await ctx.db.transaction(async (tx) => {
    if (!(await spendCode(tx, user.id, code))) throw new UserError(WRONG, "code");
    await tx.query(`update app_auth.users set totp_enabled_at = null, totp_secret_enc = null, totp_last_step = null, updated_at = now() where id = $1`, [user.id]);
    await tx.query(`delete from app_auth.backup_codes where user_id = $1`, [user.id]);
    await forgetDevices(tx, user.id);
  });
  await notify(ctx, user, "two_step_off");
}

/** ten new backup codes; the old ones stop working */
export async function renewBackupCodes(ctx: Pick<AuthCtx, "db">, user: SessionUser, code: string): Promise<string[]> {
  await hit(ctx.db, LIMITS.twoStepPerUser(user.id));
  return ctx.db.transaction(async (tx) => {
    if (!(await spendCode(tx, user.id, code))) throw new UserError(WRONG, "code");
    return freshBackupCodes(tx, user.id);
  });
}

/** a notice, not part of the change: if it can't be sent, the change still stands */
async function notify(ctx: AuthCtx, user: SessionUser, template: "two_step_on" | "two_step_off") {
  await sendAuthEmail(ctx.db, { userId: user.id, to: user.email, template, vars: { url: `${ctx.appUrl}/forgot-password` } }, ctx.transport).catch(() => {});
}
