import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listJobs } from "@/lib/services/jobs";
import { listContacts } from "@/lib/services/lists";
import { Amount, EmptyState, Table, TBody, Td, TFoot, Th, THead, Tr, cn } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ExpensesTabs } from "../tabs";
import { JobForm } from "./job-forms";

export const metadata: Metadata = { title: "Jobs" };
type SP = Promise<{ show?: string }>;

/** profit by job: what each earned and cost, from the transactions tagged with it */
async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const show = sp.show === "done" ? "done" : "active";
  const canWrite = can(company.role, "write");
  const [jobs, customers] = await Promise.all([listJobs(db, company.id, { status: show }), canWrite ? listContacts(db, company.id, { kind: "customer", today }) : Promise.resolve([])]);
  const tab = (key: "active" | "done", label: string) => (
    <Link href={key === "done" ? "/expenses/jobs?show=done" : "/expenses/jobs"} aria-current={show === key ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm", show === key ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{label}</Link>
  );
  const sum = (k: "income_cents" | "cost_cents" | "profit_cents") => jobs.reduce((s, j) => s + j[k], 0);
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      {canWrite && <JobForm customers={customers.map((c) => ({ id: c.id, name: c.display_name }))} />}
      <section aria-labelledby="jobs-h" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="jobs-h" className="text-sm font-semibold">Profit by job</h2>
          <nav aria-label="Which jobs" className="flex gap-1">{tab("active", "Active")}{tab("done", "Done")}</nav>
        </div>
        {jobs.length === 0 ? (
          <EmptyState title={show === "active" ? "No active jobs" : "No finished jobs"} body="Add a job, then pick it on an invoice, bill or expense (there’s a Job box at the bottom of each one) to see what the job made." />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-bg">
            <Table>
              <caption className="sr-only">Profit by job</caption>
              <THead><tr><Th>Job</Th><Th className="hidden sm:table-cell">Customer</Th><Th numeric>Income</Th><Th numeric>Costs</Th><Th numeric>Profit</Th><Th numeric className="hidden md:table-cell">Margin</Th></tr></THead>
              <TBody>
                {jobs.map((j) => (
                  <Tr key={j.id}>
                    <Td><Link href={`/expenses/jobs/${j.id}`} className="text-accent underline-offset-2 hover:underline">{j.name}</Link><span className="block text-xs text-muted">{j.txns} transaction{j.txns === 1 ? "" : "s"}</span></Td>
                    <Td className="hidden sm:table-cell">{j.customer ?? <span className="text-muted">—</span>}</Td>
                    <Td numeric><Amount cents={j.income_cents} /></Td>
                    <Td numeric><Amount cents={j.cost_cents} /></Td>
                    <Td numeric className={cn("font-semibold", j.profit_cents < 0 && "text-danger")}><Amount cents={j.profit_cents} /></Td>
                    <Td numeric className="hidden md:table-cell">{j.income_cents > 0 ? `${Math.round((j.profit_cents / j.income_cents) * 100)}%` : "—"}</Td>
                  </Tr>
                ))}
              </TBody>
              <TFoot><tr><Td className="font-semibold">Total</Td><Td className="hidden sm:table-cell" /><Td numeric><Amount cents={sum("income_cents")} /></Td><Td numeric><Amount cents={sum("cost_cents")} /></Td><Td numeric className="font-semibold"><Amount cents={sum("profit_cents")} /></Td><Td className="hidden md:table-cell" /></tr></TFoot>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}

export default function JobsPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Jobs" description="What each job earned, what it cost, and what you made" />
      <PageBody className="flex flex-col gap-5">
        <ExpensesTabs current="jobs" />
        <Suspense fallback={<TableSkeleton rows={5} />}><Body searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
