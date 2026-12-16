import { actionContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { docPdfData, pdfFileName } from "@/lib/services/documents";
import { renderDocPdf } from "@/lib/pdf/invoice";

/**
 * the PDF of an invoice, sales receipt or credit memo in your own books. `?as=statement` or
 * `?as=invoice` gives an invoice the same PDF under the other title, whichever it was saved with.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const [{ db, companyId, today }, { id }] = await Promise.all([actionContext("read"), params]);
  const found = isUuid(id) ? await docPdfData(db, companyId, id, today) : null;
  if (!found) return new Response("Not found", { status: 404 });
  const as = new URL(req.url).searchParams.get("as");
  const isInvoice = found.kind === "Invoice" || found.kind === "Statement"; // only an invoice is titled either way
  const data = isInvoice && as === "statement" ? { ...found, kind: "Statement" as const } : isInvoice && as === "invoice" ? { ...found, kind: "Invoice" as const } : found;
  const pdf = await renderDocPdf(data);
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${pdfFileName(data).replace(/[^\w.-]/g, "_")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
