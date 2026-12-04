import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { reconcileReport, type RecLine } from "@/lib/services/reconcile";
import { TYPE_LABEL, txnHref } from "@/lib/util/txn-labels";
import { Amount, Banner, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { Missing } from "@/components/app/missing";
import { PrintButton } from "@/components/app/print-button";

export const metadata: Metadata = { title: "Reconciliation report" };
type P = Promise<{ id: string }>;
type SP = Promise<{ finished?: string }>;

function Lines({ title, lines, card, empty }: { title: string; lines: RecLine[]; card: boolean; empty: string }) {
  const total = lines.reduce((s, l) => s + l.cents, 0);
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="text-base font-semibold">{title} <span className="num text-sm font-normal text-muted">({lines.length})</span></h2>
      {lines.length === 0 ? <p className="text-sm text-muted">{empty}</p> : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table density="compact">
            <THead><tr><Th>Date</Th><Th>Type</Th><Th className="hidden sm:table-cell">Name</Th><Th numeric>{card ? "Owed" : "Amount"}</Th></tr></THead>
            <TBody>
              {lines.map((l) => (
                <Tr key={l.id}>
                  <Td className="num whitespace-nowrap">{formatDate(l.txn_date)}</Td>
                  <Td><Link href={txnHref(l.txn_type, l.id)} className="text-accent underline-offset-2 hover:underline">{TYPE_LABEL[l.txn_type] ?? l.txn_type}{l.doc_number ? ` ${l.doc_number}` : ""}</Link></Td>
                  <Td className="hidden max-w-64 truncate sm:table-cell">{l.contact ?? l.memo}</Td>
                  <Td numeric><Amount cents={l.cents} /></Td>
                </Tr>
              ))}
            </TBody>
            <TFoot><tr><Td colSpan={3} className="hidden sm:table-cell">Total</Td><Td className="sm:hidden">Total</Td><Td numeric><Amount cents={total} /></Td></tr></TFoot>
          </Table>
        </div>
      )}
    </section>
  );
}

async function Loaded({ params, searchParams }: { params: P; searchParams: SP }) {
  const { db, company } = await appContext();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const r = isUuid(id) ? await reconcileReport(db, company.id, id) : null;
  if (!r) return <Missing what="reconciliation report" back={{ href: "/reconcile/history", label: "Reconciliation history" }} />;
  const card = r.account_type === "credit_card";
  const cleared = r.cleared.reduce((s, l) => s + l.cents, 0);
  return (
    <>
      <PageHeader title={`${r.account}: statement ending ${formatDate(r.statement_end_date)}`} description={`Reconciliation report${r.completed_at ? `, finished ${formatDate(r.completed_at)}` : ""}`}
        actions={<><PrintButton /><Link href="/reconcile/history" className={buttonStyles({ variant: "secondary" })}>History</Link></>} />
      <PageBody className="flex max-w-4xl flex-col gap-6">
        {sp.finished && <Banner tone="success" title="Reconciled">{r.adjustment_cents ? `An adjustment of ${(Math.abs(r.adjustment_cents) / 100).toFixed(2)} was added to make it balance.` : "Your books agree with the statement."} These lines are now locked; undo the reconciliation to change them.</Banner>}
        {r.status === "undone" && <Banner tone="warning" title="This reconciliation was undone">Its lines are no longer reconciled. The report shows what it held when it was finished.</Banner>}
        <dl className="grid gap-x-8 gap-y-2 rounded-lg border border-border p-4 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted">{card ? "Beginning owed" : "Beginning balance"}</dt><dd><Amount cents={r.beginning_cents} /></dd>
          <dt className="text-muted">Cleared on this statement</dt><dd><Amount cents={cleared - r.adjustment_cents} /></dd>
          {r.adjustment_cents !== 0 && <><dt className="text-muted">Adjustment</dt><dd><Amount cents={r.adjustment_cents} /></dd></>}
          <dt className="font-semibold">{card ? "Ending owed" : "Ending balance"}</dt><dd className="font-semibold"><Amount cents={r.ending_cents} /></dd>
          <dt className="text-muted">Not yet cleared</dt><dd><Amount cents={r.uncleared.reduce((s, l) => s + l.cents, 0)} /> <span className="text-xs text-muted">(in your books on the statement date, not on the statement)</span></dd>
        </dl>
        <Lines title="Reconciled" lines={r.cleared} card={card} empty="Nothing was ticked." />
        <Lines title="Not yet cleared" lines={r.uncleared} card={card} empty="Everything up to the statement date cleared." />
      </PageBody>
    </>
  );
}

export default function ReportPage({ params, searchParams }: { params: P; searchParams: SP }) {
  return <Suspense fallback={<PageBody><TableSkeleton rows={10} /></PageBody>}><Loaded params={params} searchParams={searchParams} /></Suspense>;
}
