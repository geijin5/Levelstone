import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { workspace } from "@/lib/services/reconcile";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { Missing, NoAccess } from "@/components/app/missing";
import { formatDate } from "@/components/ui";
import { WorkspaceView } from "./workspace";

export const metadata: Metadata = { title: "Reconcile account" };
type P = Promise<{ id: string }>;

/** S11: tick what's on the statement until the difference is zero */
async function Loaded({ params }: { params: P }) {
  const { db, company } = await appContext();
  const { id } = await params;
  const w = isUuid(id) ? await workspace(db, company.id, id) : null;
  if (!w) return <Missing what="reconciliation" back={{ href: "/reconcile", label: "Reconcile" }} />;
  if (w.status !== "in_progress") redirect(`/reconcile/${id}/report`);
  if (!can(company.role, "write")) return <NoAccess what="reconcile accounts" back={{ href: "/reconcile", label: "Reconcile" }} />;
  return (
    <>
      <PageHeader title={`Reconcile ${w.account}`} description={`Statement ending ${formatDate(w.statement_end_date)}`} />
      <PageBody><WorkspaceView w={w} /></PageBody>
    </>
  );
}

export default function ReconcileAccountPage({ params }: { params: P }) {
  return <Suspense fallback={<PageBody><TableSkeleton rows={10} /></PageBody>}><Loaded params={params} /></Suspense>;
}
