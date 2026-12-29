import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { breakEven, moneyPlan } from "@/lib/services/money-plans";
import { Banner, Card, formatMoney } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { CostsSetup } from "./costs-setup";

export const metadata: Metadata = { title: "Break-even" };
const monthName = (first: string) => new Date(`${first}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

async function Body() {
  const { db, company, today } = await appContext();
  const owner = can(company.role, "write");
  const [be, plan] = await Promise.all([breakEven(db, company.id, today), moneyPlan(db, company.id, today)]);
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      {!be.has_costs ? (
        <Banner tone="info" title="Add your fixed costs to see what each shop needs to sell">{owner ? "Rent, wages, insurance and the like, below. It takes a couple of minutes." : "Ask the owner to add them."}</Banner>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            {be.shops.map((s) => {
              const ahead = s.mtd_sales_cents - s.mtd_needed_cents;
              const pct = s.month_needed_cents ? Math.min(100, (s.mtd_sales_cents / s.month_needed_cents) * 100) : 0;
              const mark = s.month_needed_cents ? Math.min(100, (s.mtd_needed_cents / s.month_needed_cents) * 100) : 0;
              return (
                <Card key={s.location_id ?? "all"} title={s.name}>
                  {s.daily_cents == null ? (
                    <p className="text-sm">Closed in {monthName(be.month)}. Its {formatMoney(s.fixed_cents)} of costs this month come out of what was saved: see the <Link href="/reports/off-season" className="text-accent underline">off-season planner</Link>.</p>
                  ) : (
                    <div className="flex flex-col gap-3">
                      <p><span className="text-2xl font-semibold">{formatMoney(s.daily_cents)}</span> <span className="text-sm text-muted">a day to break even, open {s.open_days} days in {monthName(be.month)}</span></p>
                      <div className="flex flex-wrap gap-x-6 text-sm">
                        <span>Yesterday <strong className={s.yesterday_cents >= s.daily_cents ? "" : "text-danger"}>{formatMoney(s.yesterday_cents)}</strong>{s.yesterday_cents >= s.daily_cents ? " ✓ above" : " below"}</span>
                        <span>Today so far <strong>{formatMoney(s.today_cents)}</strong></span>
                      </div>
                      <div className="flex flex-col gap-1">
                        <div className="relative h-3 overflow-hidden rounded-full bg-surface-sunken" role="img" aria-label={`${formatMoney(s.mtd_sales_cents)} sold of ${formatMoney(s.month_needed_cents)} needed this month`}>
                          <span className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${pct}%` }} />
                          <span aria-hidden className="absolute inset-y-0 w-0.5 bg-fg" style={{ left: `${mark}%` }} />
                        </div>
                        <p className="text-sm">{formatMoney(s.mtd_sales_cents)} sold this month of {formatMoney(s.month_needed_cents)} needed. {ahead >= 0 ? <>That’s <strong>{formatMoney(ahead)} ahead</strong> of where you need to be today.</> : <>That’s <strong className="text-danger">{formatMoney(-ahead)} behind</strong> where you need to be today.</>}</p>
                      </div>
                      {s.days_with_sales > 0 && <p className="text-xs text-muted">Above break-even on {s.days_above} of the last {s.days_with_sales} days with sales.</p>}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
          <p className="text-sm text-muted">
            Break-even is fixed costs ÷ open days, plus enough to cover {Math.round(be.pct * 100)}% of each sale going on stock, cups and card fees
            {be.pct_from === "books" ? " (from your books)" : be.pct_from === "none" ? " (not set yet)" : ""}. Sales are your books’ income for each shop, so today fills in as Square sales come in.
          </p>
        </>
      )}
      {owner && <Card title="Your numbers"><CostsSetup plan={plan} /></Card>}
    </div>
  );
}

export default function BreakEvenPage() {
  return (
    <>
      <PageHeader title="Break-even" description="What each shop needs to sell each day to cover its costs, and how it’s doing." actions={<Link href="/reports/off-season" className="text-sm text-accent underline">Off-season planner</Link>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense></PageBody>
    </>
  );
}
