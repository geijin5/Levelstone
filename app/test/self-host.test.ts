import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthCtx } from "@/lib/auth/service";
import { signUp, signUpAllowed } from "@/lib/auth/service";
import { createCompany } from "@/lib/services/company";
import { inviteMember } from "@/lib/services/members";
import { getTransport, smtp } from "@/lib/email/transport";
import { asUser, captureTransport, freshDb } from "./helpers";

// Self-hosting: invite-only sign-up, and SMTP chosen from SMTP_URL.

const PW = "correct horse battery";
const saved = { ...process.env };
afterEach(() => {
  for (const k of ["SIGNUPS", "SIGNUP_ALLOWED_EMAILS", "SMTP_URL", "EMAIL_FROM", "POSTMARK_SERVER_TOKEN"]) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
});

describe("invite-only sign-up", () => {
  it("lets in the first account, invited people and the allow list, and nobody else", async () => {
    const db = await freshDb();
    process.env.SIGNUPS = "invite-only";
    let ip = 0;
    const ctx = (): AuthCtx => ({ db, appUrl: "https://books.example.test", ip: `10.9.0.${++ip}`, transport: captureTransport() });

    expect(await signUpAllowed(db, "owner@example.test")).toBe(true); // nobody yet
    await signUp(ctx(), { email: "owner@example.test", password: PW });
    await expect(signUp(ctx(), { email: "stranger@example.test", password: PW })).rejects.toThrow(/by invitation/);

    const owner = (await db.query<{ id: string }>(`select id from app_auth.users where email = 'owner@example.test'`)).rows[0].id;
    await db.query(`update app_auth.users set email_verified_at = now() where id = $1`, [owner]);
    const co = await createCompany(asUser(db, owner), { name: "Home Books", timezone: "America/New_York" });
    await inviteMember(asUser(db, owner), co, { id: owner, email: "owner@example.test" }, { email: "helper@example.test", role: "standard" }, { appUrl: "https://books.example.test", transport: captureTransport() });
    await signUp(ctx(), { email: "Helper@Example.test", password: PW });

    process.env.SIGNUP_ALLOWED_EMAILS = "pat@other.test, @family.test";
    expect(await signUpAllowed(db, "pat@other.test")).toBe(true);
    expect(await signUpAllowed(db, "kid@family.test")).toBe(true);
    expect(await signUpAllowed(db, "kid@family.test.evil")).toBe(false);
    // an existing account still gets the usual (silent) treatment, so sign-up doesn't reveal who has one
    await expect(signUp(ctx(), { email: "owner@example.test", password: PW })).resolves.toBeUndefined();

    process.env.SIGNUPS = "open";
    expect(await signUpAllowed(db, "stranger@example.test")).toBe(true);
  });
});

describe("email transport", () => {
  it("uses SMTP when SMTP_URL is set, and Postmark first when both are", () => {
    delete process.env.POSTMARK_SERVER_TOKEN;
    process.env.SMTP_URL = "smtp://user:pass@127.0.0.1:2525";
    process.env.EMAIL_FROM = "Books <books@example.test>";
    expect(getTransport().name).toBe("smtp");
    process.env.POSTMARK_SERVER_TOKEN = "pm-token";
    expect(getTransport().name).toBe("postmark");
    expect(smtp("smtp://127.0.0.1:2525", "a@b.test").name).toBe("smtp");
  });
});

/** just enough of an SMTP server to accept one message */
function fakeSmtp(): Promise<{ port: number; received: Promise<string>; close: () => void }> {
  return new Promise((ready) => {
    let resolve!: (s: string) => void;
    const received = new Promise<string>((r) => (resolve = r));
    const server = net.createServer((sock) => {
      let data = false, body = "";
      sock.write("220 fake ESMTP\r\n");
      sock.on("data", (chunk) => {
        for (const line of chunk.toString().split("\r\n")) {
          if (data) {
            if (line === ".") { data = false; sock.write("250 OK id=fake-1\r\n"); resolve(body); } else body += line + "\n";
            continue;
          }
          if (!line) continue;
          const cmd = line.slice(0, 4).toUpperCase();
          if (cmd === "EHLO" || cmd === "HELO") sock.write("250-fake\r\n250 8BITMIME\r\n");
          else if (cmd === "DATA") { data = true; sock.write("354 go\r\n"); }
          else if (cmd === "QUIT") { sock.write("221 bye\r\n"); sock.end(); }
          else sock.write("250 OK\r\n");
        }
      });
    });
    server.listen(0, "127.0.0.1", () => ready({ port: (server.address() as net.AddressInfo).port, received, close: () => server.close() }));
  });
}

describe("SMTP delivery", () => {
  it("sends the message, with the business's name and an attachment", async () => {
    const srv = await fakeSmtp();
    try {
      const t = smtp(`smtp://127.0.0.1:${srv.port}?ignoreTLS=true`, "Books <books@example.test>");
      const r = await t.send({
        to: "pat@example.test", subject: "Invoice 1001", text: "Hello", html: "<p>Hello</p>", tag: "invoice", fromName: "Pat's Plumbing via Books",
        attachments: [{ name: "Invoice-1001.pdf", contentType: "application/pdf", content: new Uint8Array([37, 80, 68, 70]) }],
      });
      expect(r.id).toBeTruthy();
      const raw = await srv.received;
      expect(raw).toMatch(/From: "Pat's Plumbing via Books" <books@example\.test>/);
      expect(raw).toContain("Subject: Invoice 1001");
      expect(raw).toContain("Invoice-1001.pdf");
    } finally {
      srv.close();
    }
  });
});
