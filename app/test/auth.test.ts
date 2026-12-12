import { beforeEach, describe, expect, it } from "vitest";
import type { BaseDb } from "@/lib/db/core";
import {
  changePassword, cleanupAuth, confirmEmailLink, createSession, deleteAccount, deletionPlan, endAllSessions, endSession,
  requestPasswordReset, requestSignInLink, resetPassword, sessionUser, setIdleMinutes, signInWithPassword, signUp, type AuthCtx,
} from "@/lib/auth/service";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { RateLimited } from "@/lib/auth/rate-limit";
import { sendAuthEmail, EmailFailed } from "@/lib/email/send";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice, createPayment } from "@/lib/services/transactions";
import { saveAttachment } from "@/lib/services/attachments";
import { readFile } from "@/lib/storage/files";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";

let db: BaseDb;
let mail: ReturnType<typeof captureTransport>;
let ctx: AuthCtx;
let ipN = 0;
const PW = "correct horse battery";

beforeEach(async () => {
  db ??= await freshDb();
  mail = captureTransport();
  ctx = { db, appUrl: "https://books.example.test", ip: `10.0.0.${++ipN}`, transport: mail };
});

const userCount = async (email: string) => Number((await db.query<{ n: number }>(`select count(*)::int n from app_auth.users where email = $1`, [email])).rows[0].n);

describe("passwords", () => {
  it("hashes with a salt and verifies", async () => {
    const a = await hashPassword(PW), b = await hashPassword(PW);
    expect(a).not.toBe(b);
    expect(a.startsWith("scrypt$32768$8$1$")).toBe(true);
    expect(await verifyPassword(PW, a)).toBe(true);
    expect(await verifyPassword(PW + "x", a)).toBe(false);
    expect(await verifyPassword(PW, null)).toBe(false);
  });
});

describe("sign up → verify → sign in", () => {
  it("sends a verification link; the account can't sign in until it's used, once", async () => {
    await signUp(ctx, { email: "  New.Person@Example.test ", password: PW });
    expect(await userCount("new.person@example.test")).toBe(1);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].to).toBe("new.person@example.test");
    expect(mail.lastLink()).toMatch(/^https:\/\/books\.example\.test\/auth\/confirm\?token=.+&kind=verify_email$/);
    const token = mail.tokenFrom();

    const early = await signInWithPassword(ctx, { email: "new.person@example.test", password: PW });
    expect(early).toEqual({ ok: false, reason: "unverified" });
    expect(mail.sent).toHaveLength(2); // a fresh link, and the first one is now dead
    expect(await confirmEmailLink(ctx, token, "verify_email")).toBeNull();

    const id = await confirmEmailLink(ctx, mail.tokenFrom(), "verify_email");
    expect(id).toBeTruthy();
    expect(await confirmEmailLink(ctx, mail.tokenFrom(), "verify_email")).toBeNull(); // single use
    expect(await signInWithPassword(ctx, { email: "NEW.person@example.test", password: PW })).toEqual({ ok: true, userId: id });
    expect(await signInWithPassword(ctx, { email: "new.person@example.test", password: "wrong password!" })).toEqual({ ok: false, reason: "invalid" });
    expect(await signInWithPassword(ctx, { email: "nobody@example.test", password: PW })).toEqual({ ok: false, reason: "invalid" });
  });

  it("signing up with a taken email tells the owner by email and changes nothing", async () => {
    await makeUser(db, "taken@example.test");
    await signUp(ctx, { email: "taken@example.test", password: "a different password" });
    expect(await userCount("taken@example.test")).toBe(1);
    expect(mail.sent[0].subject).toMatch(/already have/);
  });

  it("rejects short passwords and bad emails with a field message", async () => {
    await expect(signUp(ctx, { email: "x@example.test", password: "short" })).rejects.toThrow(/at least 10/);
    await expect(signUp(ctx, { email: "not-an-email", password: PW })).rejects.toThrow(/valid email/);
    await expect(signUp(ctx, { email: "spaces@example.test", password: "          " })).rejects.toThrow(/at least 10/);
  });

  it("an expired link doesn't work", async () => {
    await signUp(ctx, { email: "slow@example.test", password: PW });
    await db.query(`update app_auth.tokens set expires_at = now() - interval '1 second'`);
    expect(await confirmEmailLink(ctx, mail.tokenFrom(), "verify_email")).toBeNull();
    expect(await confirmEmailLink(ctx, "not-a-token", "verify_email")).toBeNull();
  });
});

describe("magic link and password reset", () => {
  it("unknown emails get no email and no error (no account probing)", async () => {
    await requestSignInLink(ctx, { email: "ghost@example.test" });
    await requestPasswordReset(ctx, { email: "ghost@example.test" });
    expect(mail.sent).toHaveLength(0);
  });

  it("a sign-in link signs in once, and also verifies the email", async () => {
    const id = (await db.query<{ id: string }>(`insert into app_auth.users (email) values ('link@example.test') returning id`)).rows[0].id;
    await requestSignInLink(ctx, { email: "link@example.test" });
    const t = mail.tokenFrom();
    expect(await confirmEmailLink(ctx, t, "verify_email")).toBeNull(); // wrong purpose
    expect(await confirmEmailLink(ctx, t, "sign_in")).toBe(id);
    expect(await confirmEmailLink(ctx, t, "sign_in")).toBeNull();
    expect((await db.query<{ v: Date | null }>(`select email_verified_at v from app_auth.users where id = $1`, [id])).rows[0].v).not.toBeNull();
  });

  it("reset sets the new password, signs out everywhere, and notifies", async () => {
    const id = await makeUser(db, "forgot@example.test");
    const s1 = await createSession(db, id), s2 = await createSession(db, id);
    await requestPasswordReset(ctx, { email: "forgot@example.test" });
    expect(mail.lastLink()).toContain("/reset-password?token=");
    const t = mail.tokenFrom();
    await expect(resetPassword(ctx, t, "short")).rejects.toThrow();
    expect(await resetPassword(ctx, t, "brand new password")).toBe(id);
    expect(await resetPassword(ctx, t, "another new password")).toBeNull();
    expect(await sessionUser(db, s1)).toBeNull();
    expect(await sessionUser(db, s2)).toBeNull();
    expect(mail.sent.at(-1)?.subject).toMatch(/password was changed/);
    expect((await signInWithPassword(ctx, { email: "forgot@example.test", password: "brand new password" })).ok).toBe(true);
  });

  it("changing the password keeps this session and ends the others", async () => {
    const id = await makeUser(db, "changer@example.test");
    await db.query(`update app_auth.users set password_hash = $2 where id = $1`, [id, await hashPassword(PW)]);
    const mine = await createSession(db, id), other = await createSession(db, id);
    const me = (await sessionUser(db, mine))!;
    await expect(changePassword(ctx, me, "wrong one!!", "next password 1")).rejects.toThrow(/current password/);
    await changePassword(ctx, me, PW, "next password 1");
    expect(await sessionUser(db, mine)).not.toBeNull();
    expect(await sessionUser(db, other)).toBeNull();
  });
});

describe("sessions", () => {
  it("stores only a hash; ends one or all; ignores junk and unverified users", async () => {
    const id = await makeUser(db);
    const token = await createSession(db, id, "test agent");
    const stored = (await db.query<{ id: string }>(`select id from app_auth.sessions where user_id = $1`, [id])).rows[0].id;
    expect(stored).not.toContain(token);
    const u = await sessionUser(db, token);
    expect(u?.id).toBe(id);
    await endSession(db, u!.sessionId);
    expect(await sessionUser(db, token)).toBeNull();
    const a = await createSession(db, id), b = await createSession(db, id);
    await endAllSessions(db, id);
    expect(await sessionUser(db, a)).toBeNull();
    expect(await sessionUser(db, b)).toBeNull();
    expect(await sessionUser(db, undefined)).toBeNull();
    expect(await sessionUser(db, "x".repeat(43))).toBeNull();
    const unverified = (await db.query<{ id: string }>(`insert into app_auth.users (email) values ('unv@example.test') returning id`)).rows[0].id;
    expect(await sessionUser(db, await createSession(db, unverified))).toBeNull();
    await db.query(`update app_auth.sessions set expires_at = now() - interval '1 minute' where user_id = $1`, [id]);
    expect((await cleanupAuth(db)).sessions).toBeGreaterThanOrEqual(0);
  });

  const idleFor = (userId: string, mins: number) =>
    db.query(`update app_auth.sessions set last_seen_at = now() - make_interval(mins => $2) where user_id = $1`, [userId, mins]);

  it("ends after the user's own inactivity limit; using it starts the clock again", async () => {
    const id = await makeUser(db);
    const token = await createSession(db, id);
    expect((await sessionUser(db, token))?.idleMinutes).toBe(30);
    await idleFor(id, 29);
    expect(await sessionUser(db, token)).not.toBeNull();
    const seen = (await db.query<{ recent: boolean }>(`select last_seen_at > now() - interval '1 minute' as recent from app_auth.sessions where user_id = $1`, [id])).rows[0];
    expect(seen.recent).toBe(true);
    await idleFor(id, 33);
    expect(await sessionUser(db, token)).toBeNull();
    expect((await cleanupAuth(db)).sessions).toBeGreaterThanOrEqual(1);

    await setIdleMinutes(db, id, 5);
    const short = await createSession(db, id);
    await idleFor(id, 8);
    expect(await sessionUser(db, short)).toBeNull();
    await setIdleMinutes(db, id, 0); // a longer limit doesn't bring a timed-out session back
    expect(await sessionUser(db, short)).toBeNull();

    const never = await createSession(db, id);
    await idleFor(id, 10_000);
    expect(await sessionUser(db, never)).not.toBeNull();
    for (const bad of [7, -5, NaN]) await expect(setIdleMinutes(db, id, bad)).rejects.toThrow("Pick one of the times");
  });
});

describe("rate limits", () => {
  it("locks out password guessing per email after 10 tries", async () => {
    await makeUser(db, "target@example.test");
    for (let i = 0; i < 10; i++) {
      ctx.ip = `192.168.${i}.1`; // different IPs: the per-email limit still applies
      await signInWithPassword(ctx, { email: "target@example.test", password: "guess guess " + i });
    }
    await expect(signInWithPassword(ctx, { email: "target@example.test", password: "guess guess x" })).rejects.toBeInstanceOf(RateLimited);
  });

  it("limits emails to one address", async () => {
    await makeUser(db, "spam@example.test");
    for (let i = 0; i < 5; i++) { ctx.ip = `172.16.0.${i}`; await requestSignInLink(ctx, { email: "spam@example.test" }); }
    await expect(requestSignInLink(ctx, { email: "spam@example.test" })).rejects.toBeInstanceOf(RateLimited);
  });
});

describe("email delivery", () => {
  it("retries, then records the send", async () => {
    const flaky = captureTransport(2);
    await sendAuthEmail(db, { userId: null, to: "r@example.test", template: "sign_in", vars: { url: "https://x.test" } }, flaky, [1, 1]);
    const row = (await db.query<{ status: string; attempts: number }>(`select status, attempts from app_auth.system_emails order by created_at desc limit 1`)).rows[0];
    expect(row).toEqual({ status: "sent", attempts: 3 });
  });

  it("gives up after 3 attempts and leaves a failed row (dead letter)", async () => {
    const down = captureTransport(99);
    await expect(sendAuthEmail(db, { userId: null, to: "r@example.test", template: "sign_in", vars: { url: "https://x.test" } }, down, [1, 1])).rejects.toBeInstanceOf(EmailFailed);
    const row = (await db.query<{ status: string; attempts: number; last_error: string }>(`select status, attempts, last_error from app_auth.system_emails order by created_at desc limit 1`)).rows[0];
    expect(row).toMatchObject({ status: "failed", attempts: 3, last_error: "provider down" });
  });
});

describe("account deletion", () => {
  async function userWithBooks(email: string) {
    const id = await makeUser(db, email);
    await db.query(`update app_auth.users set password_hash = $2 where id = $1`, [id, await hashPassword(PW)]);
    const u = asUser(db, id);
    const co = await createCompany(u, { name: `Books of ${email}`, timezone: "UTC" });
    const cust = await createContact(u, co, { kind: "customer", displayName: "Customer" });
    const income = (await u.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
    const checking = (await u.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
    const item = await createItem(u, co, { name: "Work", type: "service", incomeAccountId: income });
    const inv = await createInvoice(u, co, { customerId: cust, txnDate: "2026-01-10", dueDate: "2026-02-10", lines: [{ itemId: item, qty: "1", rateCents: "5000" }] });
    await createPayment(u, co, { customerId: cust, txnDate: "2026-01-20", depositToAccountId: checking, amountCents: 5000, applications: [{ invoiceId: inv, amountCents: 5000 }] });
    await u.query(`update companies set closing_date = '2026-06-30' where id = $1`, [co]); // closed books must not block deletion
    const token = await createSession(db, id);
    return { id, co, me: (await sessionUser(db, token))!, token };
  }

  it("erases books only this user had, through closed periods, and the user", async () => {
    const { id, co, me, token } = await userWithBooks("leaving@example.test");
    await expect(deleteAccount(ctx, me, "wrong password")).rejects.toThrow(/password/);
    await deleteAccount(ctx, me, PW);
    const tables = (await db.query<{ t: string }>(`select table_name t from information_schema.columns where table_schema='public' and column_name='company_id'`)).rows.map((r) => r.t);
    for (const t of tables) {
      const rel = (await db.query<{ k: string }>(`select table_type k from information_schema.tables where table_schema='public' and table_name=$1`, [t])).rows[0].k;
      if (rel !== "BASE TABLE") continue;
      expect(Number((await db.query<{ n: number }>(`select count(*)::int n from ${t} where company_id = $1`, [co])).rows[0].n), t).toBe(0);
    }
    expect(await userCount("leaving@example.test")).toBe(0);
    expect(Number((await db.query<{ n: number }>(`select count(*)::int n from app_auth.sessions where user_id = $1`, [id])).rows[0].n)).toBe(0);
    expect(await sessionUser(db, token)).toBeNull();
    expect(mail.sent.at(-1)?.subject).toMatch(/deleted/);
  });

  it("deletes the account's uploaded files from storage, not just their rows (BUG-036)", async () => {
    const { id, co, me } = await userWithBooks("files-leaving@example.test");
    await saveAttachment(asUser(db, id), co, { name: "receipt.pdf", bytes: Buffer.from("%PDF-1.4\n% a receipt\n") }, null);
    const path = (await db.query<{ p: string }>(`select storage_path p from attachments where company_id = $1`, [co])).rows[0].p;
    await expect(readFile(path)).resolves.toBeTruthy();
    await deleteAccount(ctx, me, PW);
    await expect(readFile(path)).rejects.toThrow();
  });

  it("won't orphan shared books: the last admin must hand over first", async () => {
    const owner = await userWithBooks("owner@example.test");
    const partner = await makeUser(db, "partner@example.test");
    await db.query(`insert into company_members (company_id, user_id, role) values ($1, $2, 'standard')`, [owner.co, partner]);
    expect((await deletionPlan(db, owner.id)).blocked.map((c) => c.id)).toEqual([owner.co]);
    await expect(deleteAccount(ctx, owner.me, PW)).rejects.toThrow(/only admin/);

    await db.query(`update company_members set role = 'admin' where user_id = $1`, [partner]);
    await deleteAccount(ctx, owner.me, PW);
    expect(Number((await db.query<{ n: number }>(`select count(*)::int n from companies where id = $1`, [owner.co])).rows[0].n)).toBe(1);
    expect(Number((await db.query<{ n: number }>(`select count(*)::int n from transactions where company_id = $1`, [owner.co])).rows[0].n)).toBeGreaterThan(0);
    const audit = (await db.query<{ user_id: string | null }>(`select user_id from audit_events where company_id = $1 and entity_type = 'company_members' and action = 'delete'`, [owner.co])).rows;
    expect(audit.length).toBe(1);
  });
});
