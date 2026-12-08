import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listRecurring, scheduleText } from "@/lib/services/recurring";
import { Amount, Banner, EmptyState, Table, TBody, Td, Th, THead, Tr, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { RecurringControls } from "./recurring-controls";

export const metadata: Metadata = { title: "Recurring transactions" };
type SP = Promise<{ saved?: string }>;
const TYPE: Record<string, string> = { invoice: "Invoice", expense: "Expense", bill: "Bill" };
const VIEW: Record<string, string> = { invoice: "/sales/invoices", expense: "/expenses/expenses", bill: "/expenses/bills" };

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company }, sp] = await Promise.all([appContext(), searchParams]);
  const rows = await listRecurring(db, company.id);
  const canWrite = can(company.role, "write");
  return (
    <div className="flex max-w-6xl flex-col gap-4">
      {sp.saved === "1" && <Banner tone="success" title="Recurring transaction saved">It’s made automatically each morning it’s due.</Banner>}
      {rows.length === 0 ? (
        <EmptyState title="Nothing repeats yet" body="Open an invoice, expense or bill you make every month, like rent or a retainer, and choose Make recurring." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-bg">
          <Table>
            <caption className="sr-only">Recurring transactions</caption>
            <THead><tr><Th>Name</Th><Th>Type</Th><Th className="hidden md:table-cell">Schedule</Th><Th>Next</Th><Th numeric>Amount</Th>{canWrite && <Th><span className="sr-only">Actions</span></Th>}</tr></THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.id}>
                  <Td>
                    <span className="font-medium">{r.name}</span>
                    {r.who && <span className="block text-xs text-muted">{r.who}</span>}
                    {r.last_error && <span className="block text-xs text-danger">Stopped: {r.last_error}</span>}
                    {r.last_made_id && <Link href={`${VIEW[r.txn_type]}/${r.last_made_id}`} className="block text-xs text-accent underline underline-offset-2">Last made {formatDate(r.last_made!)}</Link>}
                  </Td>
                  <Td>{TYPE[r.txn_type]}{r.auto_send ? <span className="block text-xs text-muted">Emailed</span> : null}</Td>
                  <Td className="hidden md:table-cell">{scheduleText(r.interval_unit, r.interval_every, r.day_of_month)}{r.end_date ? `, until ${formatDate(r.end_date)}` : r.max_occurrences ? `, ${r.occurrences} of ${r.max_occurrences} made` : ""}</Td>
                  <Td className="num">{r.is_active && r.next_run_on ? formatDate(r.next_run_on) : <span className="text-muted">{r.next_run_on ? "Paused" : "Finished"}</span>}</Td>
                  <Td numeric><Amount cents={r.amount_cents} /></Td>
                  {canWrite && <Td><RecurringControls id={r.id} name={r.name} active={r.is_active} finished={!r.next_run_on} /></Td>}
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export default function RecurringPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Recurring transactions" description="Invoices, expenses and bills made for you on a schedule. To add one, open the transaction and choose Make recurring." />
      <PageBody><Suspense fallback={<TableSkeleton rows={4} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
