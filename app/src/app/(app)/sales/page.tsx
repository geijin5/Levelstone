import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Receipt } from "lucide-react";
import { appContext } from "@/lib/context";
import { listSales, salesMoneyBar } from "@/lib/services/transactions";
import { Amount, EmptyState, StatusPill, Table, TBody, Td, Th, THead, Tr, buttonStyles, formatDate, type Status } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { MoneyBarLinks } from "@/components/app/money-bar-links";
import { txnHref } from "@/components/app/txn-view";

export const metadata: Metadata = { title: "Sales" };
type SP = Promise<{ status?: string; type?: string }>;

const TYPE_LABEL: Record<string, string> = { invoice: "Invoice", payment: "Payment", sales_receipt: "Sales receipt", credit_memo: "Credit memo", estimate: "Estimate" };
const FILTERS = [
  { key: "", label: "All" }, { key: "overdue", label: "Overdue" }, { key: "open", label: "Unpaid" }, { key: "paid", label: "Paid" },
];

async function SalesList({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const sp = await searchParams;
  const status = FILTERS.some((f) => f.key === sp.status) ? sp.status || null : null;
  const [rows, bar] = await Promise.all([listSales(db, company.id, { today, status, type: sp.type }), salesMoneyBar(db, company.id, today)]);
  return (
    <div className="flex flex-col gap-6">
      <MoneyBarLinks
        base="/sales"
        active={status}
        segments={[
          { key: "overdue", label: "overdue", count: bar.overdue_n, cents: Number(bar.overdue_c), filter: "overdue" },
          { key: "open", label: "not due yet", count: bar.open_n, cents: Number(bar.open_c), filter: "open" },
          { key: "paid", label: "paid in the last 30 days", count: bar.paid_n, cents: Number(bar.paid_c), filter: "paid" },
        ]}
      />
      <nav aria-label="Filter sales" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link key={f.key} href={f.key ? `/sales?status=${f.key}` : "/sales"} aria-current={(status ?? "") === f.key ? "page" : undefined}
            className="rounded-pill border border-border-strong px-3 py-1 text-sm hover:bg-surface aria-[current=page]:border-accent aria-[current=page]:bg-accent-subtle aria-[current=page]:font-semibold aria-[current=page]:text-accent">
            {f.label}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        status ? (
          <EmptyState title="Nothing matches this filter" body="Try another filter, or show everything." action={<Link href="/sales" className={buttonStyles({ variant: "secondary" })}>Show all sales</Link>} />
        ) : (
          <EmptyState icon={<Receipt />} title="No sales yet" body="Your invoices and the payments you receive show up here." action={<Link href="/sales/invoices/new" className={buttonStyles()}>Create an invoice</Link>} />
        )
      ) : (
        <div className="rounded-lg border border-border">
          <Table>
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
                  <Td><StatusPill status={(r.is_overdue ? "overdue" : r.status) as Status} label={r.txn_type === "payment" && r.status === "open" ? "Not deposited" : undefined} /></Td>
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
        description="Invoices and the payments you've received"
        actions={<><Link href="/sales/payments/new" className={buttonStyles({ variant: "secondary" })}>Receive payment</Link><Link href="/sales/invoices/new" className={buttonStyles()}>New invoice</Link></>}
      />
      <PageBody>
        <Suspense fallback={<TableSkeleton />}><SalesList searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
