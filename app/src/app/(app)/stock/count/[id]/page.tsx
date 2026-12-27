import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { countSheet, summarise } from "@/lib/services/stock-count";
import { formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { Counter } from "./counter";
import { CountSummary } from "./summary";

export const metadata: Metadata = { title: "Stock count" };
type P = Promise<{ id: string }>;

async function Body({ params }: { params: P }) {
  const [{ db, company }, { id }] = await Promise.all([appContext(), params]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await countSheet(db, company.id, id);
  if (!s) notFound();
  const title = `Stock count${s.count.location ? ` at ${s.count.location}` : ""}`;
  const editable = !s.count.finished_at && can(company.role, "write");
  return (
    <>
      <PageHeader title={title} description={<>{formatDate(s.count.started_at.slice(0, 10))}{s.count.finished_at ? ` · finished by ${s.count.finished_by ?? "someone"}` : ""} · <Link href="/stock/count" className="underline">All counts</Link></>} />
      <PageBody>
        {editable
          ? <Counter countId={id} locationId={s.count.location_id} lines={s.lines} summary={summarise(s)} />
          : <CountSummary summary={summarise(s)} finished />}
      </PageBody>
    </>
  );
}

export default function CountSheetPage({ params }: { params: P }) {
  return <Suspense fallback={<><PageHeader title="Stock count" /><PageBody><TableSkeleton rows={6} /></PageBody></>}><Body params={params} /></Suspense>;
}
