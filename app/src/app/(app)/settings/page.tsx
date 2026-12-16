import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getBaseDb } from "@/lib/db/client";
import { ENTITY_TYPES, getCompanySettings, hasClosingPassword } from "@/lib/services/accounting";
import { buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { loadLogo, logoDataUrl } from "@/lib/services/logo";
import { SettingsForm } from "./settings-form";
import { serverSetupFor } from "@/lib/services/server-request";
import { getStarted } from "@/lib/services/get-started";
import { ShowGetStarted } from "../get-started-hide";

export const metadata: Metadata = { title: "Settings" };

async function Loaded() {
  const { db, company } = await appContext();
  const [s, hasPassword] = await Promise.all([getCompanySettings(db, company.id), hasClosingPassword(await getBaseDb(), company.id)]);
  if (!s) return null;
  const logo = await loadLogo(s.logo_path);
  return <SettingsForm s={s} logoUrl={logo ? logoDataUrl(logo) : null} entityTypes={ENTITY_TYPES} hasPassword={hasPassword} canEdit={can(company.role, "manage_company")} />;
}

async function AuditLink() {
  const { db, company, user } = await appContext();
  const [server, start] = await Promise.all([serverSetupFor(user), can(company.role, "manage_company") ? getStarted(db, company.id) : null]);
  return (
    <>
      {start?.hidden && <ShowGetStarted />}
      {server && <Link href="/settings/server" className={buttonStyles({ variant: "secondary" })}>Server setup</Link>}
      <Link href="/settings/invoice-style" className={buttonStyles({ variant: "secondary" })}>Invoice style</Link>
      <Link href="/settings/users" className={buttonStyles({ variant: "secondary" })}>Users</Link>
      <Link href="/settings/automation" className={buttonStyles({ variant: "secondary" })}>Automatic emails</Link>
      <Link href="/settings/recurring" className={buttonStyles({ variant: "secondary" })}>Recurring</Link>
      <Link href="/settings/import" className={buttonStyles({ variant: "secondary" })}>Import</Link>
      <Link href="/settings/taxes" className={buttonStyles({ variant: "secondary" })}>Taxes</Link>
      <Link href="/taxes/setup" className={buttonStyles({ variant: "secondary" })}>Sales tax</Link>
      <Link href="/settings/locations" className={buttonStyles({ variant: "secondary" })}>Locations</Link>
      {can(company.role, "export_books") && <Link href="/settings/export" className={buttonStyles({ variant: "secondary" })}>Export your books</Link>}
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
