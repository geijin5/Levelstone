import { timingSafeEqual } from "node:crypto";
import { getBaseDb } from "@/lib/db/client";
import { fromPostmark, fromRawEmail, receiveEmail, type InboundEmail } from "@/lib/services/inbox";

/**
 * Inbound mail from the mail service (Postmark inbound JSON). Set the webhook URL to
 *   https://<user>:<INBOUND_EMAIL_SECRET>@<your app>/api/webhooks/inbound-email
 * (Basic auth), or send the secret in an X-Inbound-Secret header.
 * An email can also come as it was sent (Content-Type: message/rfc822), with the address it was
 * delivered to in X-Envelope-To: that's what the scripts in deploy/google and deploy/cloudflare do.
 * Unknown addresses get a 200 so the service doesn't keep retrying them.
 */
const MAX_BODY = 40 * 1024 * 1024;

function authorized(req: Request): boolean {
  const secret = process.env.INBOUND_EMAIL_SECRET;
  if (!secret) return false;
  const basic = req.headers.get("authorization")?.match(/^Basic\s+(.+)$/i)?.[1];
  const given = req.headers.get("x-inbound-secret") ?? (basic ? Buffer.from(basic, "base64").toString("utf8").split(":").slice(1).join(":") : "");
  const a = Buffer.from(given), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!process.env.INBOUND_EMAIL_SECRET) return new Response("Email in isn't set up", { status: 503 });
  if (!authorized(req)) return new Response("Unauthorized", { status: 401 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return new Response("Too large", { status: 413 });
  let mail: InboundEmail;
  if (/^message\/rfc822\b/i.test(req.headers.get("content-type") ?? "")) {
    const to = req.headers.get("x-envelope-to");
    if (!to) return new Response("X-Envelope-To is missing", { status: 400 });
    const raw = Buffer.from(await req.arrayBuffer());
    if (!raw.length) return new Response("Empty email", { status: 400 });
    if (raw.length > MAX_BODY) return new Response("Too large", { status: 413 });
    mail = fromRawEmail(raw, to);
  } else {
    try { mail = fromPostmark(await req.json()); } catch { return new Response("Bad JSON", { status: 400 }); }
  }
  const r = await receiveEmail(await getBaseDb(), mail);
  if (r.status !== "saved") console.info(`inbound email: ${r.status}`);
  return Response.json({ status: r.status });
}
