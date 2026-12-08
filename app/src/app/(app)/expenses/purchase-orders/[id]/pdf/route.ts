import { actionContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { getPurchaseOrder, poFileName, poPdfData } from "@/lib/services/purchase-orders";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const [{ db, companyId }, { id }] = await Promise.all([actionContext("read"), params]);
  const po = isUuid(id) ? await getPurchaseOrder(db, companyId, id) : null;
  if (!po) return new Response("Not found", { status: 404 });
  const pdf = await renderDocPdf(await poPdfData(db, companyId, po));
  return new Response(Buffer.from(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${poFileName(po).replace(/[^\w.-]/g, "_")}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
