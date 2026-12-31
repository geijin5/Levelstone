import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { listAccounts } from "@/lib/services/lists";
import { salesMoneyBar } from "@/lib/services/transactions";
import { profitAndLoss } from "@/lib/services/reports";
import { rangeFor } from "@/lib/util/periods";
import { Card, Skeleton, Stat, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { MoneyBarLinks } from "@/components/app/money-bar-links";
import { can } from "@/lib/auth/permissions";
import { cashForecast } from "@/lib/services/cashflow";
import { homeTodos, topCustomers } from "@/lib/services/dashboard";
import { AlertTriangle, ArrowRight, Camera, ClipboardCheck, ScanLine, Info, Server } from "lucide-react";
import { serverSetupFor } from "@/lib/services/server-request";
import { progress } from "@/lib/services/server-setup";
import { headsUp } from "@/lib/services/weather";
import { Amount, cn, formatDate, formatMoney } from "@/components/ui";
import { GetStartedCard } from "./get-started";
import { StaffHome } from "./staff-home";
import { BreakEvenCard } from "./break-even-card";
import { ShiftNotesCard } from "./shift-notes-card";
import { EventsCard } from "./events-card";
import { PriceMenuCard } from "./price-menu-card";

export const metadata: Metadata = { title: "Home" };

/** self-hosting: the server's owner sees what's left to set up until it's all done (or they hide it) */
async function ServerSetupCard() {
  const { user } = await appContext();
  const setup = await serverSetupFor(user);
  if (!setup || setup.dismissed) return null;
  const p = progress(setup.steps);
  if (p.done === p.total) return null;
  return (
    <Card title={`Finish setting up your server: ${p.done} of ${p.total} done`} className="mb-6"
      action={<Link href="/settings/server" className={buttonStyles({ size: "sm" })}>Open setup</Link>}>
      <ul className="grid gap-2 sm:grid-cols-2" aria-label="Server setup steps left">
        {p.left.map((s) => (
          <li key={s.key}>
            <Link href="/settings/server" className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface">
              {s.state === "warning" ? <AlertTriangle aria-hidden className="size-4 shrink-0 text-warning" /> : <Server aria-hidden className="size-4 shrink-0 text-info" />}
              <span className="flex-1">{s.title}</span><ArrowRight aria-hidden className="size-4 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** today's weather at each shop, and what days like it have meant for sales */
async function HeadsUpCard() {
  const { db, company, today } = await appContext();
  const items = await headsUp(db, company.id, today).catch(() => []);
  if (!items.length) return null;
  const shops = new Set(items.map((i) => i.shop)).size;
  return (
    <Card title="Weather and business" className="mb-6">
      <ul className="grid gap-3 sm:grid-cols-2">
        {items.map((i) => (
          <li key={`${i.place_id}:${i.day}`} className="flex flex-col gap-0.5 text-sm">
            <span><strong>{i.when}{shops > 1 && i.shop ? ` at ${i.shop}` : ""}:</strong> {i.high != null ? `${Math.round(i.high)}°F` : ""}{i.summary ? `, ${i.summary.toLowerCase()}` : ""}{i.rain_chance ? ` · ${i.rain_chance}% rain` : ""}</span>
            {i.line && <span className={i.tone === "busier" ? "text-success" : "text-danger"}>{i.line}</span>}
            {i.expect_cents != null && company.role !== "staff" && <span className="text-muted">Expect about {formatMoney(i.expect_cents)} in sales.</span>}
          </li>
        ))}
      </ul>
      {company.role !== "staff" && <Link href="/reports/weather" className="mt-3 inline-block text-sm text-accent underline">Sales and weather</Link>}
    </Card>
  );
}

async function Dashboard() {
  const { db, company, today } = await appContext();
  if (company.role === "staff") return <StaffHome />;
  const month = rangeFor("this-month", today, company.fiscal_year_start_month);
  const prev = rangeFor("last-month", today, company.fiscal_year_start_month);
  // last month up to the same day, so the comparison is like for like
  const prevTo = (() => { const d = `${prev.from.slice(0, 8)}${today.slice(8, 10)}`; return d > prev.to ? prev.to : d; })();
  const [accounts, bar, pl, plPrev, forecast, top, todos] = await Promise.all([
    listAccounts(db, company.id),
    salesMoneyBar(db, company.id, today),
    profitAndLoss(db, company.id, month.from, month.to),
    profitAndLoss(db, company.id, prev.from, prevTo),
    cashForecast(db, company.id, today, 90),
    topCustomers(db, company.id, today),
    homeTodos(db, company.id, today, { canWrite: can(company.role, "write") }),
  ]);
  const delta = pl.netIncome - plPrev.netIncome;
  const cashNow = accounts.filter((a) => a.account_type === "bank").reduce((s, a) => s + a.balance_cents, 0);
  const banks = accounts.filter((a) => a.account_type === "bank");
  const holding = accounts.find((a) => a.system_role === "undeposited_funds");
  const income = pl.rows.find((r) => r.kind === "total" && r.label === "Total income");
  const expenses = pl.rows.find((r) => r.kind === "total" && r.label === "Total expenses");
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {can(company.role, "write") && (
        <div className="grid grid-cols-2 gap-3 sm:hidden">
          <Link href="/expenses/receipt" className={cn(buttonStyles({ variant: "secondary" }), "h-12 text-base")}><Camera aria-hidden className="size-5" />Snap a receipt</Link>
          <Link href="/stock/scan" className={cn(buttonStyles({ variant: "secondary" }), "h-12 text-base")}><ScanLine aria-hidden className="size-5" />Scan stock</Link>
          <Link href="/checklists" className={cn(buttonStyles({ variant: "secondary" }), "col-span-2 h-12 text-base")}><ClipboardCheck aria-hidden className="size-5" />Checklists</Link>
        </div>
      )}
      {todos.length > 0 && (
        <Card title="Needs attention" className="lg:col-span-3">
          <ul className="grid gap-2 sm:grid-cols-2">
            {todos.map((t) => (
              <li key={t.key}>
                <Link href={t.href} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface">
                  {t.tone === "warning" ? <AlertTriangle aria-hidden className="size-4 shrink-0 text-warning" /> : <Info aria-hidden className="size-4 shrink-0 text-info" />}
                  <span className="flex-1">{t.text}</span><ArrowRight aria-hidden className="size-4 text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title="Money owed to you" className="lg:col-span-3" action={<Link href="/sales/invoices/new" className={buttonStyles({ size: "sm" })}>New invoice</Link>}>
        <MoneyBarLinks
          base="/sales"
          active={null}
          segments={[
            { key: "overdue", label: "overdue", count: bar.overdue_n, cents: Number(bar.overdue_c), filter: "overdue" },
            { key: "open", label: "not due yet", count: bar.open_n, cents: Number(bar.open_c), filter: "open" },
            { key: "paid", label: "paid in the last 30 days", count: bar.paid_n, cents: Number(bar.paid_c), filter: "paid" },
          ]}
        />
      </Card>
      <Card title="Bank accounts (in your books)">
        <ul className="flex flex-col gap-4">
          {banks.map((b) => <li key={b.id}><Stat label={b.name} cents={b.balance_cents} /></li>)}
          {holding && holding.balance_cents !== 0 && (
            <li><Stat label="Payments not yet deposited" cents={holding.balance_cents} hint={<Link href="/sales/deposits/new" className="text-accent hover:underline">Record a deposit</Link>} /></li>
          )}
        </ul>
      </Card>
      <Card title="This month" action={<Link href="/reports/profit-and-loss?preset=this-month" className="text-sm text-accent hover:underline">Profit and loss</Link>}>
        <div className="flex flex-col gap-4">
          <Stat label="Net income" cents={pl.netIncome} size="lg"
            hint={<span className={cn(delta > 0 && "text-success", delta < 0 && "text-danger")}>{delta === 0 ? "Same as" : delta > 0 ? <><Amount cents={delta} /> more than</> : <><Amount cents={-delta} /> less than</>} last month by this date</span>} />
          <div className="flex gap-8">
            <Stat label="Income" cents={income?.kind === "total" ? income.cents : 0} />
            <Stat label="Expenses" cents={expenses?.kind === "total" ? expenses.cents : 0} />
          </div>
        </div>
      </Card>
      <Card title="Cash, next 90 days" action={<Link href="/reports/cash-flow-forecast" className="text-sm text-accent hover:underline">Forecast</Link>}>
        <div className="flex flex-col gap-4">
          <Stat label="In the bank now" cents={cashNow} size="lg" />
          <div className="flex flex-col gap-0.5">
            <span className="text-xs text-muted">Lowest point</span>
            <span className={cn("num text-lg font-bold", forecast.low.cents < 0 ? "text-danger" : "text-fg")}><Amount cents={forecast.low.cents} /></span>
            <span className="text-xs text-muted">{forecast.low.cents < cashNow ? `around ${formatDate(forecast.low.date)}` : "Your balance stays above today’s"}</span>
          </div>
        </div>
      </Card>
      <Card title="Top customers, last 90 days" action={<Link href="/sales/customers" className="text-sm text-accent hover:underline">Customers</Link>}>
        {top.length === 0 ? <p className="text-sm text-muted">No sales in the last 90 days.</p> : (
          <ol className="flex flex-col gap-2 text-sm">
            {top.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3">
                <Link href={`/sales/customers/${c.id}`} className="min-w-0 truncate text-accent hover:underline">{c.name}</Link>
                <Amount cents={c.cents} />
              </li>
            ))}
          </ol>
        )}
      </Card>
      <Card title="Get things done">
        <ul className="flex flex-col gap-2 text-sm">
          <li><Link href="/sales/invoices/new" className="text-accent hover:underline">Create an invoice</Link></li>
          <li><Link href="/sales/payments/new" className="text-accent hover:underline">Record a payment you received</Link></li>
          <li><Link href="/reports/balance-sheet" className="text-accent hover:underline">See what you own and owe</Link></li>
          <li><Link href="/accounting/accounts" className="text-accent hover:underline">Look through your accounts</Link></li>
        </ul>
      </Card>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="grid gap-6 lg:grid-cols-3">
      <Skeleton className="h-36 lg:col-span-3" /><Skeleton className="h-48" /><Skeleton className="h-48" /><Skeleton className="h-48" />
    </div>
  );
}

export default function HomePage() {
  return (
    <>
      <PageHeader title="Home" />
      <PageBody><Suspense fallback={null}><ServerSetupCard /></Suspense><Suspense fallback={null}><GetStartedCard /></Suspense><Suspense fallback={null}><HeadsUpCard /></Suspense><Suspense fallback={null}><EventsCard /></Suspense><Suspense fallback={null}><PriceMenuCard /></Suspense><Suspense fallback={null}><BreakEvenCard /></Suspense><Suspense fallback={null}><ShiftNotesCard /></Suspense><Suspense fallback={<DashboardSkeleton />}><Dashboard /></Suspense></PageBody>
    </>
  );
}
