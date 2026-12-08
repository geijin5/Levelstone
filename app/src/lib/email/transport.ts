import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

/** contentId: shown inside the email body as <img src="cid:..."> instead of as a separate file */
export type Attachment = { name: string; contentType: string; content: Uint8Array; contentId?: string };
/** fromName: the display name on the From line (the address is always EMAIL_FROM's) */
export type OutgoingEmail = { to: string; subject: string; text: string; html: string; tag: string; replyTo?: string; fromName?: string; attachments?: Attachment[] };

/**
 * The From line with a different display name, e.g. "Joe's Plumbing via Levelstone" <books@levelstone.com>.
 * The address stays the verified one; only the name changes. Quotes, angle brackets, backslashes and
 * line breaks are taken out of the name so it can never change the address or add a header.
 */
export function fromWithName(from: string, name: string | undefined): string {
  if (!name) return from;
  const address = (from.match(/<([^<>\s]+@[^<>\s]+)>\s*$/) ?? [])[1] ?? from.trim();
  const clean = name.replace(/[\r\n\t"\\<>]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  return clean ? `"${clean}" <${address}>` : from;
}
export interface Transport { name: string; send(m: OutgoingEmail): Promise<{ id: string }> }

/** Postmark's official email API, with your own server token. https://postmarkapp.com/developer/api/email-api */
export function postmark(token: string, from: string): Transport {
  return {
    name: "postmark",
    async send(m) {
      const res = await fetch("https://api.postmarkapp.com/email", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": token },
        body: JSON.stringify({
          From: fromWithName(from, m.fromName), To: m.to, Subject: m.subject, TextBody: m.text, HtmlBody: m.html, Tag: m.tag, MessageStream: "outbound", TrackOpens: false, TrackLinks: "None",
          ...(m.replyTo ? { ReplyTo: m.replyTo } : {}),
          ...(m.attachments?.length ? { Attachments: m.attachments.map((a) => ({ Name: a.name, ContentType: a.contentType, Content: Buffer.from(a.content).toString("base64"), ...(a.contentId ? { ContentID: `cid:${a.contentId}` } : {}) })) } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => ({}))) as { MessageID?: string; ErrorCode?: number; Message?: string };
      if (!res.ok || body.ErrorCode) throw new Error(`postmark ${res.status} ${body.ErrorCode ?? ""}: ${body.Message ?? "no message"}`);
      return { id: body.MessageID ?? "" };
    },
  };
}

export const outboxDir = () => process.env.OUTBOX_DIR ?? path.join(process.cwd(), ".data", "outbox");

/** dev and test: writes each email to a JSON file instead of sending it. See /dev/outbox. */
export function outbox(): Transport {
  return {
    name: "outbox",
    async send(m) {
      const dir = outboxDir();
      fs.mkdirSync(dir, { recursive: true });
      const id = randomUUID();
      const links = [...m.text.matchAll(/https?:\/\/\S+/g)].map((x) => x[0]);
      const stem = `${Date.now()}-${id}`;
      // attachments are written next to the message so you can open them; the JSON lists their names
      const attachments = (m.attachments ?? []).map((a, i) => {
        const file = `${stem}-${i}-${a.name.replace(/[^\w.-]+/g, "_")}`;
        fs.writeFileSync(path.join(dir, file), a.content);
        return { name: a.name, contentType: a.contentType, file, bytes: a.content.length };
      });
      fs.writeFileSync(path.join(dir, `${stem}.json`), JSON.stringify({ id, at: new Date().toISOString(), ...m, attachments, links }, null, 2));
      if (process.env.NODE_ENV !== "production") console.log(`[outbox] "${m.subject}" → ${m.to}${links[0] ? `\n         ${links[0]}` : ""}`);
      return { id };
    },
  };
}

/**
 * Any SMTP server (self-hosting: your mail provider, Gmail or Microsoft 365 with an app password,
 * Brevo, Mailgun, SES...). SMTP_URL is smtp://user:pass@host:587 (STARTTLS) or smtps://...:465.
 */
export function smtp(url: string, from: string): Transport {
  let mailer: import("nodemailer").Transporter | null = null;
  return {
    name: "smtp",
    async send(m) {
      if (!mailer) {
        const nodemailer = (await import("nodemailer")).default;
        mailer = nodemailer.createTransport(url, { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 } as never);
      }
      const info = await mailer.sendMail({
        from: fromWithName(from, m.fromName), to: m.to, subject: m.subject, text: m.text, html: m.html,
        ...(m.replyTo ? { replyTo: m.replyTo } : {}),
        headers: { "X-Entity-Tag": m.tag },
        attachments: m.attachments?.map((a) => ({ filename: a.name, contentType: a.contentType, content: Buffer.from(a.content), ...(a.contentId ? { cid: a.contentId } : {}) })),
      });
      return { id: String(info.messageId ?? randomUUID()) };
    },
  };
}

/**
 * Self-hosting before email is set up: each email goes to the server's log (`docker compose logs app`),
 * so the owner can still confirm their account and copy invitation links. Settings, Server setup says so.
 */
export function serverLog(): Transport {
  return {
    name: "server-log",
    async send(m) {
      const files = m.attachments?.length ? [`Attachments (not kept): ${m.attachments.map((a) => a.name).join(", ")}`] : [];
      console.log(["", `===== EMAIL to ${m.to} (not sent: no email service is set up) =====`, `Subject: ${m.subject}`, "", m.text, ...files, "===== end of email =====", ""].join("\n"));
      return { id: randomUUID() };
    },
  };
}

/** Postmark, or SMTP, when configured. Without either: the outbox in dev, and a hard error in production (unless a test run asks for the outbox). */
export function getTransport(): Transport {
  const token = process.env.POSTMARK_SERVER_TOKEN;
  const smtpUrl = process.env.SMTP_URL;
  if (token || smtpUrl) {
    const from = process.env.EMAIL_FROM;
    if (!from) throw new Error("EMAIL_FROM is not set");
    return token ? postmark(token, from) : smtp(smtpUrl!, from);
  }
  if (process.env.EMAIL_TRANSPORT === "outbox" || process.env.NODE_ENV !== "production") return outbox();
  if (process.env.SELF_HOSTED === "1") return serverLog();
  throw new Error("Email is not configured: set EMAIL_FROM and either SMTP_URL or POSTMARK_SERVER_TOKEN");
}

export const outboxEnabled = () => !process.env.POSTMARK_SERVER_TOKEN && !process.env.SMTP_URL && (process.env.EMAIL_TRANSPORT === "outbox" || process.env.NODE_ENV !== "production");
