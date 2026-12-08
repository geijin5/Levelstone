import { actionContext } from "@/lib/context";
import { yearEndPack, yearEndSchedule } from "@/lib/services/year-end";

/**
 * A fresh copy of the year-end pack, from the books as they are now.
 * ?year=last (the fiscal year that last ended) or current (this one, so far); &file=pdf or worksheet (CSV)
 */
export async function GET(req: Request) {
  const { db, companyId, today } = await actionContext("read");
  const q = new URL(req.url).searchParams;
  const company = (await db.query<{ fiscal_year_start_month: number }>(`select fiscal_year_start_month from companies where id = $1`, [companyId])).rows[0];
  if (!company) return new Response("Not found", { status: 404 });
  const s = yearEndSchedule(today, company.fiscal_year_start_month);
  const fy = q.get("year") === "current" ? { start: s.current.start, end: today } : s.last;
  const pack = await yearEndPack(db, companyId, fy);
  const stem = `year-end-${fy.end.slice(0, 4)}${q.get("year") === "current" ? "-so-far" : ""}`;
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (q.get("file") === "worksheet") {
    const ws = pack.csvs.find((c) => c.name === "tax-worksheet.csv");
    if (!ws) return new Response("No tax form is chosen, so there's no worksheet.", { status: 404, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
    return new Response(ws.content, { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${stem}-tax-worksheet.csv"` } });
  }
  return new Response(Buffer.from(pack.pdf), { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${stem}.pdf"` } });
}
