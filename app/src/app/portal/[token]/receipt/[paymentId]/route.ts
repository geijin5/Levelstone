import { getBaseDb } from "@/lib/db/client";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { pdfFileName, receiptPdfData } from "@/lib/services/documents";
import { portalByToken, portalPaymentOk } from "@/lib/services/portal";

/** a receipt for one of the customer's payments, from their portal link */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; paymentId: string }> }) {
  const { token, paymentId } = await params;
  const base = await getBaseDb();
  const p = await portalByToken(base, token);
  const data = p && (await portalPaymentOk(base, p, paymentId)) ? await receiptPdfData(base, p.company_id, paymentId) : null;
  if (!data) return new Response("This receipt isn’t available.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const pdf = await renderDocPdf(data);
  return new Response(Buffer.from(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${pdfFileName(data).replace(/[^\w.-]/g, "_")}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" },
  });
}
