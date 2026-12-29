import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { alertPrefs } from "@/lib/services/alerts";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { AlertsForm } from "./alerts-form";

export const metadata: Metadata = { title: "Alerts" };

async function Body() {
  const { db, company, user } = await appContext();
  const p = await alertPrefs(db, company.id, user.id);
  return <AlertsForm initial={p} email={user.email} money={company.role !== "staff"} />;
}

export default function AlertsPage() {
  return (
    <>
      <PageHeader title="Alerts" description="Hear when stock runs out or a checklist reading is off, by email or on your phone. These are your own settings." />
      <PageBody><Suspense fallback={<TableSkeleton rows={4} />}><Body /></Suspense></PageBody>
    </>
  );
}
