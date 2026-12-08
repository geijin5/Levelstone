import { afterEach, describe, expect, it, vi } from "vitest";
import { isServerAdmin, progress, readStatus, serverSteps, setStatus, clearStatus } from "@/lib/services/server-setup";
import { getTransport } from "@/lib/email/transport";
import { asUser, freshDb, makeUser } from "./helpers";

const KEYS = ["SELF_HOSTED", "APP_URL", "TRUST_PROXY", "SMTP_URL", "POSTMARK_SERVER_TOKEN", "EMAIL_FROM", "DATA_ENCRYPTION_KEY", "CRON_SECRET", "SIGNUPS", "SERVER_ADMIN_EMAILS", "NODE_ENV", "EMAIL_TRANSPORT", "BETA_MAX_COMPANIES"];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const env = process.env as Record<string, string | undefined>;
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete env[k]; else env[k] = saved[k]; } });

const viaCf = { host: "books.example.test", https: true, viaCloudflare: true };
const state = (steps: ReturnType<typeof serverSteps>, key: string) => steps.find((s) => s.key === key)!.state;

describe("server setup checklist", () => {
  it("starts with everything to do, and finishes when the server is set up", async () => {
    for (const k of KEYS) delete env[k];
    const now = new Date("2026-12-07T12:00:00Z");
    let steps = serverSteps({}, { host: null, https: false, viaCloudflare: false }, now);
    expect(progress(steps).done).toBe(0);
    expect(state(steps, "signups")).toBe("warning");

    Object.assign(env, {
      APP_URL: "https://books.example.test", TRUST_PROXY: "cloudflare", SMTP_URL: "smtp://u:p@mail.test:587", EMAIL_FROM: "Books <b@example.test>",
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), CRON_SECRET: "x", SIGNUPS: "invite-only", BETA_MAX_COMPANIES: "none",
    });
    const recent = { at: new Date("2026-12-07T09:17:00Z"), detail: null };
    steps = serverSteps({ cron: recent, backup: { ...recent, detail: "20261207-0330, 2.1M" }, email_test: recent, key_saved: recent, offsite_backups: recent }, viaCf, now);
    expect(progress(steps)).toMatchObject({ done: 8, total: 8, left: [] });
    expect(steps.find((s) => s.key === "backup")!.found).toContain("2.1M");
    expect(steps.some((s) => s.key === "cap")).toBe(false);

    // the wrong address, an old backup, a failed test email
    const old = { at: new Date("2026-12-01T00:00:00Z"), detail: null };
    steps = serverSteps({ cron: recent, backup: old, email_test: old, email_error: { at: recent.at, detail: "535 bad login" }, key_saved: recent, offsite_backups: recent },
      { ...viaCf, host: "other.example.test" }, now);
    expect(state(steps, "address")).toBe("todo");
    expect(steps.find((s) => s.key === "address")!.found).toContain("other.example.test");
    expect(state(steps, "backup")).toBe("warning");
    expect(state(steps, "email")).toBe("warning");
    expect(steps.find((s) => s.key === "email")!.found).toContain("535 bad login");
  });

  it("ticks off-server backups by itself when backups reach the NAS, and warns when they don't", () => {
    const now = new Date("2026-12-07T12:00:00Z");
    const at = new Date("2026-12-07T03:30:00Z");
    let steps = serverSteps({ backup: { at, detail: "20261207-0330, 2.1M, copied to NAS" } }, viaCf, now);
    expect(state(steps, "offsite")).toBe("done");
    expect(steps.find((s) => s.key === "offsite")!.tick).toBeUndefined(); // nothing to confirm
    expect(steps.find((s) => s.key === "offsite")!.found).toContain("copied to your NAS");
    steps = serverSteps({ backup: { at, detail: "20261207-0330, 2.1M, NAS copy failed" } }, viaCf, now);
    expect(state(steps, "offsite")).toBe("warning");
    // a NAS copy from a week ago isn't good enough
    steps = serverSteps({ backup: { at: new Date("2026-11-30T03:30:00Z"), detail: "20261130-0330, 2.1M, copied to NAS" } }, viaCf, now);
    expect(state(steps, "offsite")).toBe("todo");
    // no NAS: the owner's own tick still counts
    steps = serverSteps({ backup: { at, detail: "20261207-0330, 2.1M" }, offsite_backups: { at, detail: null } }, viaCf, now);
    expect(state(steps, "offsite")).toBe("done");
  });

  it("knows the owner: the first confirmed account, or SERVER_ADMIN_EMAILS", async () => {
    const db = await freshDb();
    const first = await makeUser(db, "first@example.test");
    const second = await makeUser(db, "second@example.test");
    const firstEmail = (await db.query<{ email: string }>(`select email from app_auth.users where id = $1`, [first])).rows[0].email;
    const secondEmail = (await db.query<{ email: string }>(`select email from app_auth.users where id = $1`, [second])).rows[0].email;
    delete env.SERVER_ADMIN_EMAILS;
    expect(await isServerAdmin(db, { id: first, email: firstEmail })).toBe(true);
    expect(await isServerAdmin(db, { id: second, email: secondEmail })).toBe(false);
    env.SERVER_ADMIN_EMAILS = secondEmail.toUpperCase();
    expect(await isServerAdmin(db, { id: second, email: secondEmail })).toBe(true);
    expect(await isServerAdmin(db, { id: first, email: firstEmail })).toBe(false);
  });

  it("keeps its notes away from signed-in users' queries", async () => {
    const db = await freshDb();
    const u = await makeUser(db, "someone@example.test");
    await setStatus(db, "backup", "20261207-0330, 2.1M");
    await setStatus(db, "backup", "20261208-0330, 2.2M");
    expect((await readStatus(db)).backup?.detail).toBe("20261208-0330, 2.2M");
    await clearStatus(db, "backup");
    expect((await readStatus(db)).backup).toBeUndefined();
    await expect(asUser(db, u).query(`select * from server_status`)).rejects.toThrow(/permission denied/);
  });

  it("writes emails to the server log when self-hosted with no email service", async () => {
    for (const k of ["SMTP_URL", "POSTMARK_SERVER_TOKEN", "EMAIL_TRANSPORT"]) delete env[k];
    env.NODE_ENV = "production";
    expect(() => getTransport()).toThrow(/not configured/);
    env.SELF_HOSTED = "1";
    const t = getTransport();
    expect(t.name).toBe("server-log");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await t.send({ to: "new@example.test", subject: "Confirm your email", text: "Open https://books.example.test/auth/confirm?t=abc", html: "", tag: "auth" });
    expect(log.mock.calls[0][0]).toContain("EMAIL to new@example.test");
    expect(log.mock.calls[0][0]).toContain("/auth/confirm?t=abc");
    log.mockRestore();
  });
});
