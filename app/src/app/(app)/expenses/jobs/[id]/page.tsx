import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { getJob, jobTransactions } from "@/lib/services/jobs";
import { listContacts } from "@/lib/services/lists";
import { TYPE_LABEL, txnHref } from "@/lib/util/txn-labels";
import { Amount, Card, EmptyState, StatusPill, Table, TBody, Td, Th, THead, Tr, cn, formatDate } from "@/components/ui";
import { Missing } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { JobForm, JobStatusButtons } from "../job-forms";

export const metadata: Metadata = { title: "Job" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  const back = { href: "/expenses/jobs", label: "Jobs" };
  const job = isUuid(id) ? await getJob(db, company.id, id) : null;
  if (!job) return <Missing what="job" back={back} />;
  const canWrite = can(company.role, "write");
  const [txns, customers] = await Promise.all([jobTransactions(db, company.id, id), canWrite ? listContacts(db, company.id, { kind: "customer", today }) : Promise.resolve([])]);
  return (
    <>
      <PageHeader title={job.name} description={job.customer ? `For ${job.customer}` : "Job"} />
      <PageBody className="flex max-w-5xl flex-col gap-6">
        <div className="flex flex-wrap items-center gap-3">
          <StatusPill status={job.status === "active" ? "open" : "paid"} label={job.status === "active" ? "Active" : "Done"} />
          <Link href="/expenses/jobs" className="text-sm text-accent underline underline-offset-2">All jobs</Link>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Card title="Income"><p className="text-2xl font-semibold num"><Amount cents={job.income_cents} /></p></Card>
          <Card title="Costs"><p className="text-2xl font-semibold num"><Amount cents={job.cost_cents} /></p></Card>
          <Card title="Profit">
            <p className={cn("text-2xl font-semibold num", job.profit_cents < 0 && "text-danger")}><Amount cents={job.profit_cents} /></p>
            {job.income_cents > 0 && <p className="text-xs text-muted">{Math.round((job.profit_cents / job.income_cents) * 100)}% margin</p>}
          </Card>
        </div>
        <section aria-labelledby="txns-h" className="flex flex-col gap-2">
          <h2 id="txns-h" className="text-sm font-semibold">Transactions</h2>
          {txns.length === 0 ? (
            <EmptyState title="Nothing on this job yet" body="Open an invoice, bill or expense and pick this job in its Job box." />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-bg">
              <Table>
                <caption className="sr-only">Transactions on {job.name}</caption>
                <THead><tr><Th>Date</Th><Th>Transaction</Th><Th className="hidden sm:table-cell">Name</Th><Th numeric>Income</Th><Th numeric>Cost</Th></tr></THead>
                <TBody>
                  {txns.map((t) => (
                    <Tr key={t.id}>
                      <Td>{formatDate(t.txn_date)}</Td>
                      <Td><Link href={txnHref(t.txn_type, t.id)} className="text-accent underline-offset-2 hover:underline">{TYPE_LABEL[t.txn_type] ?? t.txn_type}{t.doc_number ? ` ${t.doc_number}` : ""}</Link></Td>
                      <Td className="hidden sm:table-cell">{t.contact ?? ""}</Td>
                      <Td numeric>{t.income_cents ? <Amount cents={t.income_cents} /> : ""}</Td>
                      <Td numeric>{t.cost_cents ? <Amount cents={t.cost_cents} /> : ""}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </section>
        {canWrite && (
          <>
            <JobForm customers={customers.map((c) => ({ id: c.id, name: c.display_name }))} job={job} />
            <JobStatusButtons id={job.id} status={job.status} />
          </>
        )}
      </PageBody>
    </>
  );
}

export default function JobPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<PageBody><TableSkeleton rows={5} /></PageBody>}><Body {...props} /></Suspense>;
}
