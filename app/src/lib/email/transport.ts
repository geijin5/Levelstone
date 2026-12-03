import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export type Attachment = { name: string; contentType: string; content: Uint8Array };
export type OutgoingEmail = { to: string; subject: string; text: string; html: string; tag: string; replyTo?: string; attachments?: Attachment[] };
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
          From: from, To: m.to, Subject: m.subject, TextBody: m.text, HtmlBody: m.html, Tag: m.tag, MessageStream: "outbound", TrackOpens: false, TrackLinks: "None",
          ...(m.replyTo ? { ReplyTo: m.replyTo } : {}),
          ...(m.attachments?.length ? { Attachments: m.attachments.map((a) => ({ Name: a.name, ContentType: a.contentType, Content: Buffer.from(a.content).toString("base64") })) } : {}),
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

/** Postmark when configured. Without it: the outbox in dev, and a hard error in production (unless a test run asks for the outbox). */
export function getTransport(): Transport {
  const token = process.env.POSTMARK_SERVER_TOKEN;
  if (token) {
    const from = process.env.EMAIL_FROM;
    if (!from) throw new Error("EMAIL_FROM is not set");
    return postmark(token, from);
  }
  if (process.env.EMAIL_TRANSPORT === "outbox" || process.env.NODE_ENV !== "production") return outbox();
  throw new Error("Email is not configured: set POSTMARK_SERVER_TOKEN and EMAIL_FROM");
}

export const outboxEnabled = () => !process.env.POSTMARK_SERVER_TOKEN && (process.env.EMAIL_TRANSPORT === "outbox" || process.env.NODE_ENV !== "production");
