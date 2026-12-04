import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ListFilter } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listRules } from "@/lib/services/banking";
import { listAccounts } from "@/lib/services/lists";
import { Banner, EmptyState, StatusPill, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { RuleRowMenu } from "./rule-menu";

export const metadata: Metadata = { title: "Bank rules" };
type SP = Promise<{ saved?: string }>;

const OPS: Record<string, string> = { contains: "contains", not_contains: "doesn't contain", is: "is", starts_with: "starts with", equals: "is", more_than: "is more than", less_than: "is less than" };

/** S08: rules file repeat bank lines the same way every time */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company } = await appContext();
  const sp = await searchParams;
  const [rules, accounts] = await Promise.all([listRules(db, company.id), listAccounts(db, company.id, { includeInactive: true })]);
  const canWrite = can(company.role, "write");
  const name = (id: string | undefined) => accounts.find((a) => a.id === id)?.name ?? "a deleted account";
  const saved = /^\d{1,5}$/.test(sp.saved ?? "") ? Number(sp.saved) : null;
  return (
    <div className="flex flex-col gap-4">
      {saved != null && (
        <Banner tone="success" title="Rule saved">
          {saved ? `It fits ${saved} ${saved === 1 ? "line" : "lines"} you've imported. They now show it as a suggestion, or were added if the rule adds automatically.` : "No lines waiting for review fit it yet. It will run on every statement you upload."}
        </Banner>
      )}
      {rules.length === 0 ? (
        <EmptyState icon={<ListFilter />} title="No rules yet" body="A rule files lines that come up again and again, like your phone bill or a software subscription, so you don't have to."
          action={canWrite ? <Link href="/banking/rules/new" className={buttonStyles()}>Create a rule</Link> : undefined} />
      ) : (
        <>
          <p className="text-sm text-muted">Rules run in this order. The first one that fits a line decides it.</p>
          <ol className="flex flex-col rounded-lg border border-border" aria-label="Rules, in the order they run">
            {rules.map((r, i) => (
              <li key={r.id} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 border-b border-border px-3 py-3 last:border-b-0 md:grid-cols-[2rem_minmax(0,14rem)_minmax(0,1fr)_minmax(0,1fr)_9rem_auto] md:items-center">
                <span className="num pt-0.5 text-sm text-muted">{i + 1}</span>
                <span className="min-w-0">
                  {canWrite ? <Link href={`/banking/rules/${r.id}`} className="font-semibold text-accent underline-offset-2 wrap-anywhere hover:underline">{r.name}</Link> : <span className="font-semibold wrap-anywhere">{r.name}</span>}
                  <span className="block text-xs text-muted">{r.direction === "in" ? "Money in" : "Money out"}{r.bank_account_ids ? ` · ${r.bank_account_ids.length} ${r.bank_account_ids.length === 1 ? "account" : "accounts"}` : " · all accounts"}</span>
                </span>
                <span className="col-start-2 min-w-0 text-sm md:col-start-auto">
                  <span className="sr-only">When </span>
                  {r.conditions.map((c, k) => (
                    <span key={k} className="block wrap-anywhere">
                      {k > 0 && <span className="text-muted">{r.match_mode === "all" ? "and " : "or "}</span>}
                      {c.field === "amount" ? "Amount" : "Description"} {OPS[c.op]} <strong>{c.field === "amount" ? `$${c.value.replace(/^\$/, "")}` : `“${c.value}”`}</strong>
                    </span>
                  ))}
                </span>
                <span className="col-start-2 min-w-0 text-sm wrap-anywhere md:col-start-auto">
                  <span className="sr-only">Then </span>
                  {r.actions.action === "exclude" ? "Exclude" : r.actions.splits.length > 1 ? `Split: ${r.actions.splits.map((s) => `${name(s.accountId)} ${s.percent}%`).join(", ")}` : name(r.actions.splits[0]?.accountId)}
                  {r.auto_confirm && <span className="block text-xs text-muted">Adds automatically</span>}
                </span>
                <span className="col-start-2 md:col-start-auto"><StatusPill status={r.is_active ? "paid" : "voided"} label={!r.is_active ? "Off" : r.waiting ? `On · ${r.waiting} waiting` : `On · used ${r.applied}×`} /></span>
                <span className="col-start-3 row-start-1 md:col-start-auto md:row-start-auto">
                  {canWrite && <RuleRowMenu id={r.id} name={r.name} active={r.is_active} first={i === 0} last={i === rules.length - 1} />}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

export default function RulesPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Bank rules" description="File repeat bank lines automatically"
        actions={<><Link href="/banking" className={buttonStyles({ variant: "secondary" })}>Back to banking</Link><Link href="/banking/rules/new" className={buttonStyles()}>New rule</Link></>} />
      <PageBody><Suspense fallback={<TableSkeleton />}><Loaded searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
