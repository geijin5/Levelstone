import { actionContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { customerStatement, statementFileName, statementPdfData } from "@/lib/services/statements";

/** a customer's statement as of today, as a PDF: /sales/statements/pdf?customer=<id> */
export async function GET(req: Request) {
  const { db, companyId, today } = await actionContext("read");
  const id = new URL(req.url).searchParams.get("customer");
  const s = isUuid(id) ? await customerStatement(db, companyId, id, today) : null;
  if (!s) return new Response("Not found", { status: 404 });
  const pdf = await renderDocPdf(await statementPdfData(db, companyId, s));
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${statementFileName(s).replace(/[^\w.-]/g, "_")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
