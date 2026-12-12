import Anthropic from "@anthropic-ai/sdk";
import { hit, LIMITS, RateLimited } from "@/lib/auth/rate-limit";
import { sameOrigin } from "@/lib/actions/same-origin";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { readReceipt, receiptReadingOn, RECEIPT_TYPES, ReceiptUnreadable, type ReceiptType } from "@/lib/receipts/read";
import { RECEIPT_READ_MAX } from "@/lib/receipts/limits";
import { suggestFromReceipt } from "@/lib/receipts/suggest";
import { sniff } from "@/lib/util/file-kind";

const no = (error: string, status: number) => Response.json({ error }, { status });

/** the photo's bytes in, what the form can be filled in with out. Nothing is stored here. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return no("Not allowed", 403);
  const { db, companyId, today } = await actionContext("write");
  if (!receiptReadingOn()) return no("Receipt reading isn’t switched on.", 404);
  if (Number(req.headers.get("content-length") ?? 0) > RECEIPT_READ_MAX) return no("That file is too large to read. Fill it in yourself.", 413);
  const bytes = Buffer.from(await req.arrayBuffer());
  if (bytes.length > RECEIPT_READ_MAX) return no("That file is too large to read. Fill it in yourself.", 413);
  const type = sniff("receipt", bytes);
  if (!type || !(RECEIPT_TYPES as readonly string[]).includes(type)) return no("That kind of file can’t be read. Fill it in yourself.", 415);
  try {
    await hit(await getBaseDb(), LIMITS.receiptReadsPerCompany(companyId));
    return Response.json(await suggestFromReceipt(db, companyId, await readReceipt(bytes, type as ReceiptType), today));
  } catch (e) {
    if (e instanceof RateLimited) return no("That’s a lot of receipts this hour. Fill this one in yourself, or try again later.", 429);
    if (e instanceof ReceiptUnreadable) return no("Couldn’t read that one. Fill it in yourself.", 422);
    // the owner needs to see these; never log the receipt
    if (e instanceof Anthropic.AuthenticationError) console.error("receipt reading: ANTHROPIC_API_KEY was refused");
    else if (e instanceof Anthropic.APIError) console.error(`receipt reading: ${e.status ?? "no connection"} ${e.message.slice(0, 200)}`);
    else console.error(e);
    return no("Couldn’t read it just now. Fill it in yourself.", 502);
  }
}
