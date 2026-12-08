import { getBaseDb } from "@/lib/db/client";
import { docByToken } from "@/lib/services/sales";
import { pdfFileName, publicPdfData } from "@/lib/services/documents";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { getDocStyle } from "@/lib/services/doc-style";

/** the customer's PDF download from the invoice link; anyone with the link can get it, as with the page */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const doc = await docByToken(await getBaseDb(), token);
  if (!doc) return new Response("This link no longer works.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const base = await getBaseDb();
  const data = { ...(await publicPdfData(doc)), style: await getDocStyle(base, doc.company_id) };
  const pdf = await renderDocPdf(data);
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${pdfFileName(data).replace(/[^\w.-]/g, "_")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    },
  });
}
