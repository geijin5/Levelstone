import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getBaseDb } from "@/lib/db/client";
import { ENTITY_TYPES, getCompanySettings, hasClosingPassword } from "@/lib/services/accounting";
import { buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Settings" };

async function Loaded() {
  const { db, company } = await appContext();
  const [s, hasPassword] = await Promise.all([getCompanySettings(db, company.id), hasClosingPassword(await getBaseDb(), company.id)]);
  if (!s) return null;
  return <SettingsForm s={s} entityTypes={ENTITY_TYPES} hasPassword={hasPassword} canEdit={can(company.role, "manage_company")} />;
}

async function AuditLink() {
  const { company } = await appContext();
  return (
    <>
      <Link href="/settings/payments" className={buttonStyles({ variant: "secondary" })}>Card payments</Link>
      {can(company.role, "read_audit") && <Link href="/settings/audit-log" className={buttonStyles({ variant: "secondary" })}>Audit log</Link>}
    </>
  );
}

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Your company’s details and how its books work." actions={<Suspense fallback={null}><AuditLink /></Suspense>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={8} />}><Loaded /></Suspense></PageBody>
    </>
  );
}
