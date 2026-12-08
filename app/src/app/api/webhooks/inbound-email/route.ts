import { timingSafeEqual } from "node:crypto";
import { getBaseDb } from "@/lib/db/client";
import { fromPostmark, receiveEmail } from "@/lib/services/inbox";

/**
 * Inbound mail from the mail service (Postmark inbound JSON). Set the webhook URL to
 *   https://<user>:<INBOUND_EMAIL_SECRET>@<your app>/api/webhooks/inbound-email
 * (Basic auth), or send the secret in an X-Inbound-Secret header.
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
  let json: Record<string, unknown>;
  try { json = await req.json(); } catch { return new Response("Bad JSON", { status: 400 }); }
  const r = await receiveEmail(await getBaseDb(), fromPostmark(json));
  if (r.status !== "saved") console.info(`inbound email: ${r.status}`);
  return Response.json({ status: r.status });
}
