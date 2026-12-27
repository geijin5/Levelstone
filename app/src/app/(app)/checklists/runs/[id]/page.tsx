import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getRun, runEditable } from "@/lib/services/checklists";
import { formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { RunView } from "./run-view";

export const metadata: Metadata = { title: "Checklist" };
type P = Promise<{ id: string }>;

async function Body({ params }: { params: P }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r = await getRun(db, company.id, id);
  if (!r) notFound();
  const tz = company.timezone || "UTC";
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  return (
    <>
      <PageHeader title={r.run.name} description={<Link href="/checklists" className="underline">All checklists</Link>} />
      <PageBody>
      <p className="mb-4 text-sm text-muted">
        {r.run.location ? `${r.run.location} · ` : ""}{formatDate(r.run.run_date)}
        {r.run.completed_at ? ` · Finished by ${r.run.completed_by ?? "someone"} at ${time(r.run.completed_at)}` : r.run.started_by ? ` · Started by ${r.run.started_by} at ${time(r.run.started_at)}` : ""}
      </p>
      <RunView runId={r.run.id} items={r.items} editable={runEditable(r.run, today) && can(company.role, "write")} finished={!!r.run.completed_at}
        checks={r.checks.map((c) => ({ item_id: c.item_id, value: c.value, out_of_range: c.out_of_range, note: c.note, who: c.done_by_email, at: time(c.done_at) }))} />
      </PageBody>
    </>
  );
}

export default async function RunPage({ params }: { params: P }) {
  return (
    <Suspense fallback={<><PageHeader title="Checklist" /><PageBody><TableSkeleton rows={8} /></PageBody></>}><Body params={params} /></Suspense>
  );
}
