import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Receipt } from "lucide-react";
import { appContext } from "@/lib/context";
import { listSales, salesMoneyBar } from "@/lib/services/transactions";
import { Amount, Button, EmptyState, Field, Input, Select, StatusPill, Table, TBody, Td, Th, THead, Tr, buttonStyles, formatDate } from "@/components/ui";
import { NewSaleMenu } from "./new-sale-menu";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { LiveRefresh } from "@/components/app/live-refresh";
import { MoneyBarLinks } from "@/components/app/money-bar-links";
import { TYPE_LABEL, docStatus, txnHref } from "@/components/app/txn-view";
import { isIsoDate } from "@/lib/util/periods";
import { getSalesTaxSettings } from "@/lib/services/sales-tax";

export const metadata: Metadata = { title: "Sales" };

/** with sales tax on, what's owed is a click away */
async function SalesTaxLink() {
  const { db, company } = await appContext();
  if (!(await getSalesTaxSettings(db, company.id)).enabled) return null;
  return <Link href="/taxes" className={buttonStyles({ variant: "secondary" })}>Sales tax</Link>;
}
type SP = Promise<{ status?: string; type?: string; from?: string; to?: string; q?: string }>;

const FILTERS = [
  { key: "", label: "All" }, { key: "overdue", label: "Overdue" }, { key: "open", label: "Unpaid" }, { key: "paid", label: "Paid" },
  { key: "undeposited", label: "Not deposited" }, { key: "draft", label: "Drafts" }, { key: "voided", label: "Void" },
];
const TYPES = [
  { key: "", label: "All types" }, { key: "invoice", label: "Invoices" }, { key: "payment", label: "Payments" },
  { key: "sales_receipt", label: "Sales receipts" }, { key: "credit_memo", label: "Credit memos" }, { key: "estimate", label: "Estimates" },
];
/** the current filters as a query string, with some changed */
const qs = (sp: Record<string, string | undefined>, patch: Record<string, string | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `/sales?${s}` : "/sales";
};

async function SalesList({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const sp = await searchParams;
  const status = FILTERS.some((f) => f.key === sp.status) ? sp.status || null : null;
  const type = TYPES.some((t) => t.key === sp.type) ? sp.type || null : null;
  const from = isIsoDate(sp.from) ? sp.from : null;
  const to = isIsoDate(sp.to) ? sp.to : null;
  const q = sp.q?.trim().slice(0, 100) || null;
  const clean = { status: status ?? undefined, type: type ?? undefined, from: from ?? undefined, to: to ?? undefined, q: q ?? undefined };
  const filtered = !!(status || type || from || to || q);
  const [rows, bar] = await Promise.all([listSales(db, company.id, { today, status, type, from, to, q }), salesMoneyBar(db, company.id, today)]);
  return (
    <div className="flex flex-col gap-6">
      <LiveRefresh />
      <MoneyBarLinks
        base="/sales"
        active={status}
        segments={[
          { key: "overdue", label: "overdue", count: bar.overdue_n, cents: Number(bar.overdue_c), filter: "overdue" },
          { key: "open", label: "not due yet", count: bar.open_n, cents: Number(bar.open_c), filter: "open" },
          { key: "paid", label: "paid in the last 30 days", count: bar.paid_n, cents: Number(bar.paid_c), filter: "paid" },
        ]}
      />
      <form role="search" aria-label="Filter sales" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:items-end">
        {status && <input type="hidden" name="status" value={status} />}
        <Field label="Type">
          <Select name="type" defaultValue={type ?? ""}>{TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select>
        </Field>
        <Field label="From"><Input type="date" name="from" defaultValue={from ?? ""} className="num" /></Field>
        <Field label="To"><Input type="date" name="to" defaultValue={to ?? ""} className="num" /></Field>
        <Field label="Customer or number"><Input type="search" name="q" defaultValue={q ?? ""} maxLength={100} /></Field>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary">Apply</Button>
          {filtered && <Link href="/sales" className={buttonStyles({ variant: "ghost" })}>Clear</Link>}
        </div>
      </form>
      <nav aria-label="Filter by status" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link key={f.key} href={qs(clean, { status: f.key || null })} aria-current={(status ?? "") === f.key ? "page" : undefined}
            className="rounded-pill border border-border-strong px-3 py-1 text-sm hover:bg-surface aria-[current=page]:border-accent aria-[current=page]:bg-accent-subtle aria-[current=page]:font-semibold aria-[current=page]:text-accent">
            {f.label}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        filtered ? (
          <EmptyState title="Nothing matches this filter" body="Try another filter, or show everything." action={<Link href="/sales" className={buttonStyles({ variant: "secondary" })}>Show all sales</Link>} />
        ) : (
          <EmptyState icon={<Receipt />} title="No sales yet" body="Invoices you create and payments you record land here, newest first. Nothing goes to a customer until you send it." action={<Link href="/sales/invoices/new" className={buttonStyles()}>Create an invoice</Link>} />
        )
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <caption className="sr-only">{rows.length === 200 ? "The 200 most recent sales that match. Narrow the dates to see older ones." : "Sales"}</caption>
            <THead>
              <tr><Th>Date</Th><Th>Type</Th><Th>No.</Th><Th>Customer</Th><Th>Due</Th><Th numeric>Balance</Th><Th numeric>Total</Th><Th>Status</Th></tr>
            </THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.id}>
                  <Td className="num whitespace-nowrap">{formatDate(r.txn_date)}</Td>
                  <Td>{TYPE_LABEL[r.txn_type]}</Td>
                  <Td><Link href={txnHref(r.txn_type, r.id)} className="text-accent hover:underline">{r.doc_number ?? "View"}<span className="sr-only"> {TYPE_LABEL[r.txn_type]} for {r.customer}</span></Link></Td>
                  <Td className="max-w-64 truncate" title={r.customer}>{r.customer}</Td>
                  <Td className="num whitespace-nowrap">{r.due_date ? formatDate(r.due_date) : ""}</Td>
                  <Td numeric><Amount cents={r.balance_cents} tone={r.balance_cents ? "default" : "muted"} /></Td>
                  <Td numeric><Amount cents={r.total_cents} /></Td>
                  <Td>{(() => { const st = docStatus({ txn_type: r.txn_type, status: r.status, is_overdue: r.is_overdue, expires_on: r.expires_on, viewed: r.viewed }, today); return <StatusPill status={st.status} label={st.label} detail={st.detail} />; })()}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export default function SalesPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader
        title="Sales"
        description="Invoices, receipts, credits and the payments you've received"
        actions={<><Suspense fallback={null}><SalesTaxLink /></Suspense><Link href="/sales/deposits/new" className={buttonStyles({ variant: "secondary" })}>Bank deposit</Link><Link href="/sales/payments/new" className={buttonStyles({ variant: "secondary" })}>Receive payment</Link><NewSaleMenu /></>}
      />
      <PageBody>
        <Suspense fallback={<TableSkeleton />}><SalesList searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
