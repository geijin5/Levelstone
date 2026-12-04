import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { History } from "lucide-react";
import { appContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { reconcileAccounts, reconcileHistory } from "@/lib/services/reconcile";
import { Amount, Button, EmptyState, Field, Select, StatusPill, Table, TBody, Td, Th, THead, Tr, buttonStyles, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { UndoButton } from "./undo-button";

export const metadata: Metadata = { title: "Reconciliation history" };
type SP = Promise<{ account?: string; undone?: string }>;

/** S12: every finished reconciliation, with its report; the latest can be undone */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company } = await appContext();
  const sp = await searchParams;
  const accounts = await reconcileAccounts(db, company.id);
  const account = isUuid(sp.account) && accounts.some((a) => a.account_id === sp.account) ? sp.account! : null;
  const rows = await reconcileHistory(db, company.id, account);
  const canUndo = company.role === "admin" || company.role === "accountant";
  return (
    <div className="flex flex-col gap-5">
      <form className="flex items-end gap-3" aria-label="Filter by account">
        <Field label="Account" className="w-64">
          <Select name="account" defaultValue={account ?? ""}>
            <option value="">All accounts</option>
            {accounts.map((a) => <option key={a.account_id} value={a.account_id}>{a.name}</option>)}
          </Select>
        </Field>
        <Button type="submit" variant="secondary">Show</Button>
      </form>
      {rows.length === 0 ? (
        <EmptyState icon={<History />} title="Nothing reconciled yet" body="When you finish reconciling a statement, it's listed here with its report."
          action={<Link href="/reconcile" className={buttonStyles({ variant: "secondary" })}>Reconcile an account</Link>} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <caption className="sr-only">Finished reconciliations, newest statement first</caption>
            <THead>
              <tr><Th>Statement ending</Th><Th className="hidden sm:table-cell">Account</Th><Th numeric className="hidden md:table-cell">Beginning</Th><Th numeric>Ending</Th><Th numeric className="hidden lg:table-cell">Adjustment</Th><Th className="hidden md:table-cell">Status</Th><Th><span className="sr-only">Actions</span></Th></tr>
            </THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.id}>
                  <Td className="num whitespace-nowrap"><Link href={`/reconcile/${r.id}/report`} className="text-accent underline-offset-2 hover:underline">{formatDate(r.statement_end_date)}<span className="sr-only">, {r.account}, report</span></Link></Td>
                  <Td className="hidden max-w-56 truncate sm:table-cell">{r.account}</Td>
                  <Td numeric className="hidden md:table-cell"><Amount cents={r.beginning_cents} /></Td>
                  <Td numeric><Amount cents={r.ending_cents} /></Td>
                  <Td numeric className="hidden lg:table-cell">{r.adjustment_cents ? <Amount cents={r.adjustment_cents} /> : <span className="text-muted">—</span>}</Td>
                  <Td className="hidden md:table-cell"><StatusPill status={r.status === "completed" ? "reconciled" : "voided"} label={r.status === "completed" ? "Reconciled" : "Undone"} detail={r.completed_at ? formatDate(r.completed_at) : undefined} /></Td>
                  <Td className="text-right">{canUndo && r.latest && r.status === "completed" && <UndoButton id={r.id} label={`${r.account}, ${formatDate(r.statement_end_date)}`} />}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export default function HistoryPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Reconciliation history" description="Statements you've reconciled, and what was on each"
        actions={<Link href="/reconcile" className={buttonStyles({ variant: "secondary" })}>Reconcile</Link>} />
      <PageBody><Suspense fallback={<TableSkeleton />}><Loaded searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
