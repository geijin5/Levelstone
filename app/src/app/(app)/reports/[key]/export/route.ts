import { actionContext } from "@/lib/context";
import { reportMeta, resolveOptions, runReport, type ReportQuery } from "@/lib/reports/run";
import { toCsv } from "@/lib/reports/csv";

/** a report as CSV, for the same period and options as the page */
export async function GET(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const [{ db, company, today }, { key }] = await Promise.all([actionContext("read"), params]);
  const meta = reportMeta(key);
  if (!meta?.built || meta.href) return new Response("Not found", { status: 404 });
  const q = Object.fromEntries(new URL(req.url).searchParams) as ReportQuery;
  const opts = resolveOptions(key, q, today, company.fiscal_year_start_month, company.accounting_method === "cash" ? "cash" : "accrual");
  const ran = await runReport(db, company, opts);
  if (!ran) return new Response("The start date is after the end date", { status: 400 });
  const period = opts.asOf ? `As of ${opts.to}` : `${opts.from} to ${opts.to}`;
  const title = ran.kind === "statement" ? ran.report.title : meta.title;
  const body = toCsv(`${company.name}: ${title}`, period, ran);
  const file = `${title} ${opts.asOf ? opts.to : `${opts.from} to ${opts.to}`}.csv`.replace(/[^\w.-]+/g, "_");
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
