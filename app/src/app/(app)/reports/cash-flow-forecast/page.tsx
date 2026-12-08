import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { cashForecast } from "@/lib/services/cashflow";
import { Amount, Banner, Card, Table, TBody, Td, Th, THead, Tr, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Cash-flow forecast" };
type SP = Promise<{ days?: string }>;

const KIND: Record<string, string> = { invoice: "Invoice due", bill: "Bill due", recurring_in: "Recurring invoice", recurring_out: "Recurring cost", estimated_tax: "Estimated tax" };

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const days = sp.days === "30" ? 30 : sp.days === "60" ? 60 : 90;
  const f = await cashForecast(db, company.id, today, days);
  const max = Math.max(1, ...f.weeks.map((w) => Math.abs(w.balance_cents)), Math.abs(f.start_cents));
  const tab = (d: 30 | 60 | 90) => (
    <Link key={d} href={`/reports/cash-flow-forecast?days=${d}`} aria-current={days === d ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm", days === d ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{d} days</Link>
  );
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <nav aria-label="How far ahead" className="flex gap-1">{([30, 60, 90] as const).map(tab)}</nav>
      {f.low.cents < 0 && (
        <Banner tone="danger" title={`Your bank balance could go below zero around ${formatDate(f.low.date)}`}>
          At its lowest it reaches <Amount cents={f.low.cents} />. Chase what’s owed to you, move a bill’s date, or plan to cover the gap.
        </Banner>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card title="In the bank today"><p className="text-2xl font-semibold num"><Amount cents={f.start_cents} /></p></Card>
        <Card title={`Lowest point, next ${days} days`}>
          <p className={cn("text-2xl font-semibold num", f.low.cents < 0 && "text-danger")}><Amount cents={f.low.cents} /></p>
          <p className="text-xs text-muted">{formatDate(f.low.date)}</p>
        </Card>
        <Card title={`In ${days} days`}><p className="text-2xl font-semibold num"><Amount cents={f.end_cents} /></p></Card>
      </div>
      {f.overdue_in_cents > 0 && (
        <p className="text-sm text-muted">This counts <Amount cents={f.overdue_in_cents} /> of overdue invoices as arriving today. If they’re paid late, your balance will be lower for a while. <Link href="/sales?filter=overdue" className="text-accent underline underline-offset-2">See overdue invoices</Link></p>
      )}
      <section aria-labelledby="weeks-h" className="flex flex-col gap-2">
        <h2 id="weeks-h" className="text-sm font-semibold">Week by week</h2>
        <div className="overflow-x-auto rounded-lg border border-border bg-bg">
          <Table>
            <caption className="sr-only">Cash forecast by week</caption>
            <THead><tr><Th>Week</Th><Th numeric>Coming in</Th><Th numeric>Going out</Th><Th numeric>Bank balance</Th><Th className="hidden md:table-cell"><span className="sr-only">Chart</span></Th></tr></THead>
            <TBody>
              {f.weeks.map((w) => (
                <Tr key={w.start}>
                  <Td>{formatDate(w.start)} to {formatDate(w.end)}</Td>
                  <Td numeric>{w.in_cents ? <Amount cents={w.in_cents} /> : <span className="text-muted">—</span>}</Td>
                  <Td numeric>{w.out_cents ? <Amount cents={-w.out_cents} /> : <span className="text-muted">—</span>}</Td>
                  <Td numeric className={cn("font-semibold", w.balance_cents < 0 && "text-danger")}><Amount cents={w.balance_cents} /></Td>
                  <Td className="hidden w-48 md:table-cell">
                    <div aria-hidden className="h-2 rounded bg-surface-sunken">
                      <div className={cn("h-2 rounded", w.balance_cents < 0 ? "bg-danger" : "bg-accent")} style={{ width: `${Math.round((Math.abs(w.balance_cents) / max) * 100)}%` }} />
                    </div>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      </section>
      <section aria-labelledby="items-h" className="flex flex-col gap-2">
        <h2 id="items-h" className="text-sm font-semibold">What’s due</h2>
        {f.items.length === 0 ? <p className="text-sm text-muted">Nothing is due in or out in the next {days} days.</p> : (
          <div className="overflow-x-auto rounded-lg border border-border bg-bg">
            <Table>
              <caption className="sr-only">Money due in and out</caption>
              <THead><tr><Th>Date</Th><Th>What</Th><Th className="hidden sm:table-cell">Who</Th><Th numeric>Amount</Th></tr></THead>
              <TBody>
                {f.items.map((i, n) => (
                  <Tr key={n}>
                    <Td>{formatDate(i.date)}{i.overdue && <span className="block text-xs text-warning">Overdue, may be late</span>}</Td>
                    <Td>{i.href ? <Link href={i.href} className="text-accent underline-offset-2 hover:underline">{i.label}</Link> : i.label}<span className="block text-xs text-muted">{KIND[i.kind]}</span></Td>
                    <Td className="hidden sm:table-cell">{i.who ?? ""}</Td>
                    <Td numeric className={i.cents > 0 ? "text-success" : undefined}><Amount cents={i.cents} /></Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </section>
      <p className="text-xs text-muted">A forecast from your bank accounts in the books, open invoices and bills at their due dates, recurring transactions, and estimated tax if you’ve turned its reminders on. Card balances aren’t counted until you pay them.</p>
    </div>
  );
}

export default function ForecastPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Cash-flow forecast" description="Your bank balance over the coming weeks, from what’s due in and out" />
      <PageBody><Suspense fallback={<TableSkeleton rows={8} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
