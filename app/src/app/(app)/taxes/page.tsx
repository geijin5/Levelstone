import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { FREQUENCIES, getSalesTaxSettings, salesTaxOwed, type AgencyOwed } from "@/lib/services/sales-tax";
import { Amount, Card, StatusPill, Table, TBody, Td, Th, THead, Tr, buttonStyles, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { txnHref } from "@/lib/util/txn-labels";
import { PayTax } from "./pay-form";

export const metadata: Metadata = { title: "Sales tax" };
const link = "text-accent underline underline-offset-2";

function AgencyCard({ a, accounts, today, canWrite }: { a: AgencyOwed; accounts: { id: string; name: string }[]; today: string; canWrite: boolean }) {
  const closed = a.periods.filter((p) => p.closed);
  const current = a.periods.find((p) => !p.closed);
  return (
    <Card title={a.active ? a.name : `${a.name} (not in use)`}>
      <div className="flex flex-col gap-5 text-sm">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs text-muted">Owed now</p>
            <Amount cents={a.owedCents} className="text-xl font-semibold" />
            <p className="text-xs text-muted">Tax collected and not yet paid, from <Link className={link} href={`/accounting/accounts/${a.accountId}/register`}>{a.account}</Link></p>
          </div>
          <p className="text-muted">Files {FREQUENCIES[a.frequency].toLowerCase()}</p>
        </div>

        {a.periods.length > 0 && (
          <div className="rounded-lg border border-border">
            <Table density="compact">
              <caption className="sr-only">{a.name}: tax by filing period</caption>
              <THead><tr><Th>Period</Th><Th numeric className="hidden sm:table-cell">Taxable sales</Th><Th numeric>Tax collected</Th><Th numeric className="hidden sm:table-cell">Paid for it</Th><Th>Status</Th></tr></THead>
              <TBody>
                {a.periods.map((p) => {
                  const left = p.collectedCents - p.paidCents;
                  return (
                    <Tr key={p.start}>
                      <Td className="sm:whitespace-nowrap">{formatDate(p.start)} to {formatDate(p.end)}</Td>
                      <Td numeric className="hidden sm:table-cell"><Amount cents={p.taxableCents} /></Td>
                      <Td numeric><Amount cents={p.collectedCents} /></Td>
                      <Td numeric className="hidden sm:table-cell"><Amount cents={p.paidCents} /></Td>
                      <Td>{!p.closed ? <StatusPill status="open" label="Open" /> : p.collectedCents === 0 && p.paidCents === 0 ? <StatusPill status="closed" label="None" /> : left <= 0 ? <StatusPill status="paid" label="Paid" /> : <StatusPill status="overdue" label="To pay" />}</Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          </div>
        )}
        <p className="text-xs text-muted">Taxable sales and tax collected count invoices, sales receipts and credit memos by their date. Your return may want the figures your state’s way (cash or accrual, exempt sales listed); check its instructions.</p>

        {current && a.rates.length > 1 && (
          <div>
            <h3 className="mb-1 font-semibold">This period by rate</h3>
            <ul className="flex flex-col gap-1">{a.rates.map((r) => <li key={r.id} className="flex justify-between gap-4"><span>{r.name} <span className="text-muted">{r.percent}%</span></span><Amount cents={r.collectedCents} /></li>)}</ul>
          </div>
        )}

        {a.payments.length > 0 && (
          <details>
            <summary className="cursor-pointer text-accent">{a.payments.length} {a.payments.length === 1 ? "payment" : "payments"}</summary>
            <ul className="mt-2 flex flex-col gap-1">
              {a.payments.map((p) => (
                <li key={p.id} className="flex flex-wrap justify-between gap-2">
                  <Link className={link} href={txnHref("journal_entry", p.id)}>{formatDate(p.date)}</Link>
                  <span className="text-muted">{p.periodStart && p.periodEnd ? `for ${formatDate(p.periodStart)} to ${formatDate(p.periodEnd)}` : p.note ?? ""}</span>
                  <Amount cents={p.cents} />
                </li>
              ))}
            </ul>
          </details>
        )}

        {canWrite && accounts.length > 0 && (
          <PayTax agencyId={a.id} agency={a.name} today={today} accounts={accounts}
            periods={closed.map((p) => ({ start: p.start, end: p.end, dueCents: Math.max(0, p.collectedCents - p.paidCents) })).reverse()} />
        )}
      </div>
    </Card>
  );
}

async function Body() {
  const { db, company, today } = await appContext();
  const canWrite = can(company.role, "write");
  const [settings, owed, accounts] = await Promise.all([
    getSalesTaxSettings(db, company.id),
    salesTaxOwed(db, company.id, today),
    db.query<{ id: string; name: string }>(`select id, name from accounts where company_id = $1 and account_type in ('bank','credit_card') and is_active order by account_type, lower(name)`, [company.id]),
  ]);
  if (!owed.length) {
    return (
      <Card title="Sales tax isn’t set up">
        <p className="mb-4 max-w-2xl text-sm text-muted">If you collect sales tax, add the agency you file with and its rate, then turn it on. Invoices and receipts then add the tax, and this page shows what you owe.</p>
        <Link href="/taxes/setup" className={buttonStyles()}>Set up sales tax</Link>
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {!settings.enabled && <p className="text-sm text-muted">Sales tax is off, so new sales charge none. <Link className={link} href="/taxes/setup">Turn it on</Link>.</p>}
      {owed.map((a) => <AgencyCard key={a.id} a={a} accounts={accounts.rows} today={today} canWrite={canWrite} />)}
    </div>
  );
}

export default function SalesTaxPage() {
  return (
    <>
      <PageHeader title="Sales tax" description="What you’ve collected for each agency, and what’s still to pay"
        actions={<Link href="/taxes/setup" className={buttonStyles({ variant: "secondary" })}>Setup</Link>} />
      <PageBody className="flex max-w-4xl flex-col gap-6">
        <Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense>
      </PageBody>
    </>
  );
}
