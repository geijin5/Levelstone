import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getBaseDb } from "@/lib/db/client";
import { taxOverview } from "@/lib/services/year-end";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { TaxesForm } from "./taxes-form";

export const metadata: Metadata = { title: "Taxes" };

async function Loaded() {
  const { db, company } = await appContext();
  const o = await taxOverview(db, await getBaseDb(), company.id);
  return <TaxesForm o={o} canManage={can(company.role, "manage_company")} canWrite={can(company.role, "write")} />;
}

export default function TaxesPage() {
  return (
    <>
      <PageHeader title="Taxes" description="Your tax form, the line each account goes on, and the year-end emails." />
      <PageBody><Suspense fallback={<TableSkeleton rows={10} />}><Loaded /></Suspense></PageBody>
    </>
  );
}
