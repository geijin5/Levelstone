import { beforeEach, describe, expect, it } from "vitest";
import type { BaseDb } from "@/lib/db/core";
import { changePassword, createSession, endAllSessions, requestPasswordReset, resetPassword, sessionUser, type AuthCtx, type SessionUser } from "@/lib/auth/service";
import { hashPassword } from "@/lib/auth/password";
import { base32, codeAt, fromBase32, matchingStep, stepNow } from "@/lib/auth/totp";
import { confirmTwoStep, deviceTrusted, finishTwoStep, issueTicket, renewBackupCodes, startTwoStep, stopTwoStep, ticketUser, trustDevice, twoStepOn, twoStepStatus } from "@/lib/auth/two-step";
import { qrGrid } from "@/lib/util/qr";
import { captureTransport, freshDb, makeUser } from "./helpers";

let db: BaseDb, mail: ReturnType<typeof captureTransport>, ctx: AuthCtx, user: SessionUser;
const PW = "correct horse battery";

beforeEach(async () => {
  db ??= await freshDb();
  mail = captureTransport();
  ctx = { db, appUrl: "https://books.example.test", ip: "10.1.1.1", transport: mail };
  const id = await makeUser(db);
  await db.query(`update app_auth.users set password_hash = $2 where id = $1`, [id, await hashPassword(PW)]);
  user = (await sessionUser(db, await createSession(db, id)))!;
});

/** a code that hasn't been used: the clock doesn't move in these tests, so forget the last one */
const code = async (secret: string) => {
  await db.query(`update app_auth.users set totp_last_step = null where id = $1`, [user.id]);
  return codeAt(secret, stepNow());
};
async function turnOn() {
  const { secret, url } = await startTwoStep(ctx, user, PW);
  return { secret, url, backup: await confirmTwoStep(ctx, user, codeAt(secret, stepNow())) };
}

describe("the codes", () => {
  it("match the standard's own examples (RFC 6238, SHA-1)", () => {
    const secret = base32(Buffer.from("12345678901234567890"));
    expect(secret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    for (const [time, want] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]] as const) {
      expect(codeAt(secret, Math.floor(time / 30))).toBe(want);
    }
    expect(fromBase32(secret).toString()).toBe("12345678901234567890");
  });

  it("allow a phone's clock to be one step off, no more", () => {
    const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", now = 1_700_000_000_000, at = stepNow(now);
    for (const d of [-1, 0, 1]) expect(matchingStep(secret, codeAt(secret, at + d), now)).toBe(at + d);
    for (const d of [-2, 2]) expect(matchingStep(secret, codeAt(secret, at + d), now)).toBeNull();
    expect(matchingStep(secret, "12345", now)).toBeNull();
  });

  it("QR codes are square, sized for the text, and refuse what won't fit", () => {
    expect(qrGrid("hello")).toHaveLength(21);
    expect(qrGrid("x".repeat(100))).toHaveLength(41);
    expect(qrGrid("x".repeat(213)).every((r) => r.length === 57)).toBe(true);
    expect(() => qrGrid("x".repeat(214))).toThrow(/too long/);
  });
});

describe("turning it on", () => {
  it("needs the password, then a code; until then signing in hasn't changed", async () => {
    await expect(startTwoStep(ctx, user, "wrong password")).rejects.toMatchObject({ field: "password" });
    const { secret, url } = await startTwoStep(ctx, user, PW);
    expect(url).toContain(`secret=${secret}`);
    expect(url).toContain(encodeURIComponent(user.email));
    expect(await twoStepOn(db, user.id)).toBe(false);
    await expect(confirmTwoStep(ctx, user, "000000")).rejects.toMatchObject({ field: "code" });
    expect(await twoStepOn(db, user.id)).toBe(false);

    const other = await createSession(db, user.id);
    const codes = await confirmTwoStep(ctx, user, codeAt(secret, stepNow()).replace(/(...)/, "$1 "));
    expect(new Set(codes).size).toBe(10);
    expect(await twoStepStatus(db, user.id)).toMatchObject({ on: true, backupLeft: 10 });
    expect(await sessionUser(db, other)).toBeNull(); // other devices sign in again
    expect(mail.sent.at(-1)?.subject).toMatch(/is on/);
    await expect(startTwoStep(ctx, user, PW)).rejects.toThrow(/already on/);
  });

  it("keeps neither the secret nor the backup codes readable in the database", async () => {
    const { secret, backup } = await turnOn();
    const raw = JSON.stringify([(await db.query(`select * from app_auth.users where id = $1`, [user.id])).rows, (await db.query(`select * from app_auth.backup_codes where user_id = $1`, [user.id])).rows]);
    expect(raw).not.toContain(secret);
    for (const c of backup) { expect(raw).not.toContain(c); expect(raw).not.toContain(c.replaceAll("-", "")); }
  });
});

describe("signing in with it", () => {
  it("a ticket and a code sign in, each once", async () => {
    const { secret } = await turnOn();
    const ticket = await issueTicket(db, user.id);
    expect(await ticketUser(db, ticket)).toBe(user.id);
    // the code that turned it on can't be used again
    await expect(finishTwoStep(ctx, ticket, codeAt(secret, stepNow()))).rejects.toMatchObject({ field: "code" });
    const c = await code(secret);
    expect(await finishTwoStep(ctx, ticket, c)).toBe(user.id); // a wrong code didn't cost the ticket
    expect(await finishTwoStep(ctx, ticket, await code(secret))).toBeNull();
    const again = await issueTicket(db, user.id);
    await db.query(`update app_auth.users set totp_last_step = $2 where id = $1`, [user.id, stepNow() + 1]);
    await expect(finishTwoStep(ctx, again, codeAt(secret, stepNow()))).rejects.toMatchObject({ field: "code" });
  });

  it("a backup code works once, however it's typed, and not for someone else", async () => {
    const { backup } = await turnOn();
    expect(await finishTwoStep(ctx, await issueTicket(db, user.id), ` ${backup[0].toUpperCase().replaceAll("-", " ")} `)).toBe(user.id);
    await expect(finishTwoStep(ctx, await issueTicket(db, user.id), backup[0])).rejects.toMatchObject({ field: "code" });
    expect((await twoStepStatus(db, user.id)).backupLeft).toBe(9);
    const other = await makeUser(db);
    await expect(finishTwoStep(ctx, await issueTicket(db, other), backup[1])).rejects.toMatchObject({ field: "code" });
  });

  it("an old ticket is refused, and guessing is stopped", async () => {
    const { secret } = await turnOn();
    const old = await issueTicket(db, user.id);
    await db.query(`update app_auth.tokens set expires_at = now() - interval '1 second' where user_id = $1`, [user.id]);
    expect(await finishTwoStep(ctx, old, await code(secret))).toBeNull();
    const ticket = await issueTicket(db, user.id);
    let stopped = "";
    for (let i = 0; i < 12 && !stopped; i++) await finishTwoStep(ctx, ticket, "000000").catch((e: Error) => { if (/Too many/.test(e.message)) stopped = e.message; });
    expect(stopped).toMatch(/Too many attempts/);
    await expect(finishTwoStep(ctx, ticket, await code(secret))).rejects.toThrow(/Too many/); // even a right one waits
  });

  it("a password reset still needs the code: no session without the second step", async () => {
    await turnOn();
    await requestPasswordReset(ctx, { email: user.email });
    expect(await resetPassword(ctx, mail.tokenFrom(), "a brand new password")).toBe(user.id);
    expect(await twoStepOn(db, user.id)).toBe(true);
  });
});

describe("trusted devices", () => {
  it("are one person's, and are forgotten on a password change, reset, sign out everywhere and turning it off", async () => {
    const { secret } = await turnOn();
    const t = await trustDevice(db, user.id);
    expect(await deviceTrusted(db, user.id, t)).toBe(true);
    expect(await deviceTrusted(db, await makeUser(db), t)).toBe(false);
    expect(await deviceTrusted(db, user.id, undefined)).toBe(false);

    const ticket = await issueTicket(db, user.id);
    await changePassword(ctx, user, PW, "another long password");
    expect(await deviceTrusted(db, user.id, t)).toBe(false);
    expect(await ticketUser(db, ticket)).toBeNull();

    const t2 = await trustDevice(db, user.id);
    await endAllSessions(db, user.id);
    expect(await deviceTrusted(db, user.id, t2)).toBe(false);

    const t3 = await trustDevice(db, user.id);
    await stopTwoStep(ctx, user, "another long password", await code(secret));
    expect(await deviceTrusted(db, user.id, t3)).toBe(false);
  });
});

describe("managing it", () => {
  it("turns off only with the password and a code", async () => {
    const { secret, backup } = await turnOn();
    await expect(stopTwoStep(ctx, user, "nope nope nope", await code(secret))).rejects.toMatchObject({ field: "password" });
    await expect(stopTwoStep(ctx, user, PW, "111111")).rejects.toMatchObject({ field: "code" });
    expect(await twoStepOn(db, user.id)).toBe(true);
    await stopTwoStep(ctx, user, PW, backup[3]);
    expect(await twoStepStatus(db, user.id)).toMatchObject({ on: false, backupLeft: 0 });
    expect(mail.sent.at(-1)?.subject).toMatch(/is off/);
  });

  it("new backup codes replace the old", async () => {
    const { secret, backup } = await turnOn();
    const next = await renewBackupCodes(ctx, user, await code(secret));
    expect(next.some((c) => backup.includes(c))).toBe(false);
    await expect(finishTwoStep(ctx, await issueTicket(db, user.id), backup[0])).rejects.toMatchObject({ field: "code" });
    expect(await finishTwoStep(ctx, await issueTicket(db, user.id), next[0])).toBe(user.id);
  });
});
