import { after } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { plaidConfigured, verifyPlaidWebhook } from "@/lib/banking/plaid";
import { handlePlaidWebhook, syncConnection } from "@/lib/services/bank-connections";

/**
 * Plaid calls this (the link token names it). The signature is checked first; then we answer at
 * once and pull the new lines after the response, so Plaid isn't kept waiting on a big first sync.
 */
export async function POST(req: Request) {
  if (!plaidConfigured()) return new Response("bank connections are not configured", { status: 503 });
  const body = await req.text();
  if (!(await verifyPlaidWebhook(body, req.headers.get("plaid-verification")))) return new Response("invalid signature", { status: 400 });
  const base = await getBaseDb();
  const r = await handlePlaidWebhook(base, body);
  if (r.sync) {
    const id = r.sync;
    after(async () => {
      try {
        await syncConnection(base, id);
      } catch (e) {
        console.error(`plaid sync after webhook failed: ${(e as Error).message}`);
      }
    });
  }
  return new Response(r.note, { status: 200 });
}
