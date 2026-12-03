import { timingSafeEqual } from "node:crypto";
import { getBaseDb } from "@/lib/db/client";
import { cleanupAuth } from "@/lib/auth/service";

/**
 * Daily housekeeping (vercel.json cron): expired sessions and links, old rate-limit windows,
 * processed webhook events older than 90 days. Vercel Cron sends `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("cron is not configured", { status: 503 });
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return new Response("unauthorized", { status: 401 });
  return Response.json(await cleanupAuth(await getBaseDb()));
}
