import { actionContext } from "@/lib/context";
import { csv1099, summary1099 } from "@/lib/services/form-1099";

/** /expenses/vendors/1099/export?year=2026 */
export async function GET(req: Request) {
  const { db, company } = await actionContext("read");
  const y = Number(new URL(req.url).searchParams.get("year"));
  if (!Number.isInteger(y) || y < 2000 || y > 2100) return new Response("Choose a year", { status: 400 });
  return new Response(csv1099(await summary1099(db, company.id, y), company.name), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="1099-summary-${y}.csv"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
