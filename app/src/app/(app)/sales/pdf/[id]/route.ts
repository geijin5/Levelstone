import { actionContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { docPdfData, pdfFileName } from "@/lib/services/documents";
import { renderDocPdf } from "@/lib/pdf/invoice";

/** the PDF of an invoice, sales receipt or credit memo in your own books */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const [{ db, companyId, today }, { id }] = await Promise.all([actionContext("read"), params]);
  const data = isUuid(id) ? await docPdfData(db, companyId, id, today) : null;
  if (!data) return new Response("Not found", { status: 404 });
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
