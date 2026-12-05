import { timingSafeEqual } from "node:crypto";
import { getBaseDb } from "@/lib/db/client";
import { cleanupAuth } from "@/lib/auth/service";
import { sweepPendingUploads } from "@/lib/services/attachments";
import { plaidConfigured } from "@/lib/banking/plaid";
import { staleConnections, syncConnection } from "@/lib/services/bank-connections";

/**
 * Daily housekeeping (vercel.json cron): expired sessions and links, old rate-limit windows,
 * processed webhook events older than 90 days, uploads started a day ago and never finished, and a
 * sync of any bank connection Plaid's webhooks haven't woken in 12 hours (the fallback).
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("cron is not configured", { status: 503 });
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return new Response("unauthorized", { status: 401 });
  const base = await getBaseDb();
  const cleaned = { ...(await cleanupAuth(base)), pendingUploads: await sweepPendingUploads(base) };
  let bankSyncs = 0, bankFailures = 0;
  if (plaidConfigured()) {
    for (const id of await staleConnections(base)) {
      try {
        const r = await syncConnection(base, id);
        if ("added" in r) bankSyncs++;
        else if (r.skipped === "error") bankFailures++;
      } catch (e) {
        bankFailures++;
        console.error(`daily bank sync failed: ${(e as Error).message}`);
      }
    }
  }
  return Response.json({ ...cleaned, bankSyncs, bankFailures });
}
