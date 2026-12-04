import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Landmark } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { reconcileAccounts } from "@/lib/services/reconcile";
import { Amount, Banner, EmptyState, buttonStyles, formatDate } from "@/components/ui";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { StartForm } from "./start-form";

export const metadata: Metadata = { title: "Reconcile" };
type SP = Promise<{ account?: string; discarded?: string }>;

/** S10: choose an account and enter what the statement says */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const sp = await searchParams;
  const accounts = await reconcileAccounts(db, company.id);
  const canWrite = can(company.role, "write");
  if (accounts.length === 0) {
    return (
      <EmptyState icon={<Landmark />} title="No bank or card accounts to reconcile" body="Add the accounts your business banks with. Each month, reconcile them against the bank's statement."
        action={canWrite ? <Link href="/accounting/accounts/new" className={buttonStyles()}>Add an account</Link> : undefined} />
    );
  }
  const chosen = isUuid(sp.account) && accounts.some((a) => a.account_id === sp.account) ? sp.account! : accounts[0].account_id;
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      {sp.discarded && <Banner tone="success" title="Reconciliation discarded">The lines you ticked in it are unticked. Nothing else changed.</Banner>}
      {canWrite ? (
        <StartForm accounts={accounts} accountId={chosen} today={today} />
      ) : (
        <Banner tone="info" title="View only">Your role can see reconciliations but not do them.</Banner>
      )}
      <section aria-labelledby="accounts-h" className="flex flex-col gap-3">
        <h2 id="accounts-h" className="text-base font-semibold">Your accounts</h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {accounts.map((a) => (
            <li key={a.account_id} className="flex min-w-0 flex-col gap-1 rounded-lg border border-border p-4 text-sm">
              <span className="truncate font-semibold" title={a.name}>{a.name}</span>
              <span className="flex justify-between gap-2 text-muted"><span>Reconciled through</span><span className="num">{a.last_end_date ? formatDate(a.last_end_date) : "never"}</span></span>
              <span className="flex justify-between gap-2 text-muted"><span>{a.account_type === "credit_card" ? "Reconciled owed" : "Reconciled balance"}</span><Amount cents={a.beginning_cents} /></span>
              {a.in_progress ? (
                <Link href={`/reconcile/${a.in_progress.id}`} className="mt-1 font-semibold text-accent underline-offset-2 hover:underline">
                  Resume: statement ending {formatDate(a.in_progress.statement_end_date)}
                </Link>
              ) : (
                <Link href={`/reconcile/history?account=${a.account_id}`} className="mt-1 text-accent underline-offset-2 hover:underline">History</Link>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function ReconcilePage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Reconcile" description="Check your books against your bank's statement, one month at a time"
        actions={<Link href="/reconcile/history" className={buttonStyles({ variant: "secondary" })}>History</Link>} />
      <PageBody><Suspense fallback={<div role="status" aria-busy="true" aria-label="Loading" className="h-96 animate-pulse rounded-lg bg-surface" />}><Loaded searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
