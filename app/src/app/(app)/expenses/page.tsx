import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Wallet } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listExpenses, purchasesMoneyBar } from "@/lib/services/purchases";
import { Amount, Banner, Button, EmptyState, Field, Input, Select, StatusPill, Table, TBody, Td, Th, THead, Tr, buttonStyles, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { MoneyBarLinks } from "@/components/app/money-bar-links";
import { TYPE_LABEL, txnHref } from "@/components/app/txn-view";
import { purchaseStatus } from "@/components/app/purchase-view";
import { isIsoDate } from "@/lib/util/periods";
import { NewExpenseMenu } from "./new-expense-menu";
import { ExpensesTabs } from "./tabs";

export const metadata: Metadata = { title: "Expenses" };
type SP = Promise<{ status?: string; type?: string; from?: string; to?: string; q?: string; paid?: string }>;

const FILTERS = [{ key: "", label: "All" }, { key: "overdue", label: "Overdue bills" }, { key: "open", label: "Unpaid bills" }, { key: "paid", label: "Paid bills" }, { key: "voided", label: "Void" }];
const TYPES = [
  { key: "", label: "All types" }, { key: "expense", label: "Expenses, checks and card charges" }, { key: "bill", label: "Bills" },
  { key: "bill_payment", label: "Bill payments" }, { key: "vendor_credit", label: "Vendor credits" },
];
const qs = (sp: Record<string, string | undefined>, patch: Record<string, string | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `/expenses?${s}` : "/expenses";
};

/** every money-out transaction: what was spent, what's owed, what's been paid */
async function ExpenseList({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const sp = await searchParams;
  const status = FILTERS.some((f) => f.key === sp.status) ? sp.status || null : null;
  const type = TYPES.some((t) => t.key === sp.type) ? sp.type || null : null;
  const from = isIsoDate(sp.from) ? sp.from : null;
  const to = isIsoDate(sp.to) ? sp.to : null;
  const q = sp.q?.trim().slice(0, 100) || null;
  const clean = { status: status ?? undefined, type: type ?? undefined, from: from ?? undefined, to: to ?? undefined, q: q ?? undefined };
  const filtered = !!(status || type || from || to || q);
  const paidCount = /^\d{1,3}$/.test(sp.paid ?? "") ? Number(sp.paid) : 0;
  const canWrite = can(company.role, "write");
  const [rows, bar] = await Promise.all([listExpenses(db, company.id, { today, status, type, from, to, q }), purchasesMoneyBar(db, company.id, today)]);
  return (
    <div className="flex flex-col gap-6">
      {paidCount > 1 && <Banner tone="success" title={`${paidCount} bill payments saved`}>One payment per vendor. They’re listed below.</Banner>}
      {sp.paid === "0" && <Banner tone="success" title="Credits applied">The bills you ticked were settled with vendor credit. No money left your account.</Banner>}
      <MoneyBarLinks
        base="/expenses"
        active={status}
        segments={[
          { key: "overdue", label: "overdue", count: bar.overdue_n, cents: bar.overdue_c, filter: "overdue" },
          { key: "open", label: "not due yet", count: bar.open_n, cents: bar.open_c, filter: "open" },
          { key: "paid", label: "paid in the last 30 days", count: bar.paid_n, cents: bar.paid_c, filter: "paid" },
        ]}
      />
      <form role="search" aria-label="Filter expenses" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:items-end">
        {status && <input type="hidden" name="status" value={status} />}
        <Field label="Type"><Select name="type" defaultValue={type ?? ""}>{TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select></Field>
        <Field label="From"><Input type="date" name="from" defaultValue={from ?? ""} className="num" /></Field>
        <Field label="To"><Input type="date" name="to" defaultValue={to ?? ""} className="num" /></Field>
        <Field label="Payee or number"><Input type="search" name="q" defaultValue={q ?? ""} maxLength={100} /></Field>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary">Apply</Button>
          {filtered && <Link href="/expenses" className={buttonStyles({ variant: "ghost" })}>Clear</Link>}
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
          <EmptyState title="Nothing matches this filter" body="Try another filter, or show everything." action={<Link href="/expenses" className={buttonStyles({ variant: "secondary" })}>Show all expenses</Link>} />
        ) : (
          <EmptyState icon={<Wallet />} title="No expenses yet" body="Record what you spend, and the bills you need to pay, so your profit is right." action={canWrite ? <Link href="/expenses/expenses/new" className={buttonStyles()}>Record an expense</Link> : undefined} />
        )
      ) : (
        <div className="rounded-lg border border-border">
          <Table>
            <caption className="sr-only">{rows.length === 200 ? "The 200 most recent that match. Narrow the dates to see older ones." : "Expenses"}</caption>
            <THead>
              <tr><Th>Date</Th><Th>Type</Th><Th className="hidden md:table-cell">No.</Th><Th className="hidden sm:table-cell">Payee</Th><Th className="hidden lg:table-cell">Category</Th><Th numeric className="hidden md:table-cell">Balance</Th><Th numeric>Total</Th><Th className="hidden sm:table-cell">Status</Th></tr>
            </THead>
            <TBody>
              {rows.map((r) => {
                const st = purchaseStatus(r);
                return (
                  <Tr key={r.id}>
                    <Td className="num whitespace-nowrap">{formatDate(r.txn_date)}</Td>
                    <Td>
                      <Link href={txnHref(r.txn_type, r.id)} className="text-accent underline-offset-2 hover:underline">{TYPE_LABEL[r.txn_type]}<span className="md:hidden">{r.doc_number ? ` ${r.doc_number}` : ""}</span><span className="sr-only">{r.payee ? ` to ${r.payee}` : ""}</span></Link>
                      <span className="block max-w-48 truncate text-xs text-muted sm:hidden">{r.payee}</span>
                    </Td>
                    <Td className="num hidden md:table-cell">{r.doc_number}</Td>
                    <Td className="hidden max-w-56 truncate sm:table-cell" title={r.payee ?? undefined}>{r.payee}</Td>
                    <Td className="hidden max-w-48 truncate text-muted lg:table-cell">{r.category}</Td>
                    <Td numeric className="hidden md:table-cell">{r.txn_type === "bill" || r.txn_type === "vendor_credit" ? <Amount cents={r.balance_cents} tone={r.balance_cents ? "default" : "muted"} /> : ""}</Td>
                    <Td numeric><Amount cents={r.total_cents} /></Td>
                    <Td className="hidden sm:table-cell"><StatusPill status={st.status} label={st.label} detail={r.is_overdue && r.due_date ? `due ${formatDate(r.due_date)}` : undefined} /></Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export default function ExpensesPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader
        title="Expenses"
        description="What you've spent, what you owe vendors, and what you've paid"
        actions={<><Link href="/expenses/pay-bills" className={buttonStyles({ variant: "secondary" })}>Pay bills</Link><NewExpenseMenu /></>}
      />
      <PageBody className="flex flex-col gap-4">
        <ExpensesTabs current="expenses" />
        <Suspense fallback={<TableSkeleton />}><ExpenseList searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
