import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { offSeason } from "@/lib/services/money-plans";
import { Banner, Card, cn, formatMoney } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Off-season planner" };
const M = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

async function Body() {
  const { db, company, today } = await appContext();
  const o = await offSeason(db, company.id, today);
  if (!o.has_costs) return <Banner tone="info" title="Add your fixed costs first">The planner needs to know what you pay each month. <Link href="/reports/break-even" className="text-accent underline">Add them on Break-even</Link>.</Banner>;
  const max = Math.max(1, ...o.months.map((m) => Math.abs(m.left_cents)));
  const noHistory = o.months.every((m) => m.from === "none");
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      {noHistory && <Banner tone="info" title="No sales from last year in your books yet">Each month is expected to sell what it sold the same month last year. Until there’s a year of sales, months show costs only.</Banner>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card title="Short in the slow months"><p className="text-2xl font-semibold">{formatMoney(o.shortfall_cents)}</p><p className="text-sm text-muted">over the next twelve months</p></Card>
        <Card title="Set aside so far"><p className="text-2xl font-semibold">{formatMoney(o.set_aside_cents)}</p><p className="text-sm text-muted"><Link href="/reports/break-even" className="text-accent underline">Change it</Link></p></Card>
        <Card title="To save in each good month">
          <p className="text-2xl font-semibold">{formatMoney(o.per_good_month_cents)}</p>
          <p className="text-sm text-muted">{o.still_to_save_cents === 0 ? "You’ve set aside enough." : o.good_months ? `across ${o.good_months} good ${o.good_months === 1 ? "month" : "months"}: about ${formatMoney(Math.ceil(o.per_good_month_cents * 12 / 52))} a week` : "No month is expected to leave money over."}</p>
        </Card>
      </div>
      <Card title="Month by month">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Expected sales, costs and what’s left over or short each month</caption>
            <thead><tr className="border-b border-border text-left text-xs text-muted"><th scope="col" className="py-2 pr-3 font-medium">Month</th><th scope="col" className="py-2 pr-3 text-right font-medium">Sales</th><th scope="col" className="py-2 pr-3 text-right font-medium">Costs</th><th scope="col" className="py-2 pr-3 text-right font-medium">Left over</th><th scope="col" className="hidden w-[40%] py-2 sm:table-cell"><span className="sr-only">Chart</span></th></tr></thead>
            <tbody>
              {o.months.map((m) => {
                const w = (Math.abs(m.left_cents) / max) * 50;
                return (
                  <tr key={`${m.year}-${m.month}`} className="border-b border-border">
                    <th scope="row" className="py-2 pr-3 text-left font-normal">{M[m.month - 1]} {m.year}</th>
                    <td className="py-2 pr-3 text-right tabular-nums">{m.from === "none" ? <span className="text-muted">—</span> : formatMoney(m.sales_cents)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatMoney(m.fixed_cents + m.variable_cents)}</td>
                    <td className={cn("py-2 pr-3 text-right font-semibold tabular-nums", m.left_cents < 0 && "text-danger")}>{m.left_cents < 0 ? `Short ${formatMoney(-m.left_cents)}` : formatMoney(m.left_cents)}</td>
                    <td className="hidden py-2 sm:table-cell" aria-hidden>
                      <div className="relative h-3">
                        <span className="absolute inset-y-0 left-1/2 w-px bg-border-strong" />
                        <span className={cn("absolute inset-y-0 rounded-sm", m.left_cents < 0 ? "bg-danger" : "bg-accent")} style={m.left_cents < 0 ? { right: "50%", width: `${w}%` } : { left: "50%", width: `${w}%` }} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="text-sm text-muted">Sales are what each month sold last year, from your books. Costs are your fixed costs for the month plus {Math.round(o.pct * 100)}% of sales for stock, cups and card fees. Change them on <Link href="/reports/break-even" className="text-accent underline">Break-even</Link>.</p>
    </div>
  );
}

export default function OffSeasonPage() {
  return (
    <>
      <PageHeader title="Off-season planner" description="How much the slow months will cost, and how much to set aside in the busy ones to get through." />
      <PageBody><Suspense fallback={<TableSkeleton rows={8} />}><Body /></Suspense></PageBody>
    </>
  );
}
