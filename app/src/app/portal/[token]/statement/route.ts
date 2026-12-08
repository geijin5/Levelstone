import { getBaseDb } from "@/lib/db/client";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { portalByToken } from "@/lib/services/portal";
import { customerStatement, statementFileName, statementPdfData } from "@/lib/services/statements";

/** the customer's statement as a PDF, from their portal link */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const base = await getBaseDb();
  const p = await portalByToken(base, token);
  const s = p ? await customerStatement(base, p.company_id, p.contact_id, p.today) : null;
  if (!p || !s) return new Response("This link no longer works.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const pdf = await renderDocPdf(await statementPdfData(base, p.company_id, s));
  return new Response(Buffer.from(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${statementFileName(s).replace(/[^\w.-]/g, "_")}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" },
  });
}
