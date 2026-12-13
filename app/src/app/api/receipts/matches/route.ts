import { actionContext } from "@/lib/context";
import { findReceiptMatches } from "@/lib/services/receipt-match";

/** what's already in the books for a receipt's amount and date, while a form is being filled in */
export async function GET(req: Request) {
  const { db, companyId } = await actionContext("write");
  const q = new URL(req.url).searchParams;
  return Response.json(await findReceiptMatches(db, companyId, { amountCents: Number(q.get("amount")), date: q.get("date") ?? "", vendorId: q.get("vendor") || null }));
}
