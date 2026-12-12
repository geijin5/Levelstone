import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/app/app-shell";
import { AccountMenu } from "@/components/app/account-menu";
import { IdleGuard } from "@/components/app/idle-guard";
import { INSTALLABLE } from "@/lib/pwa";
import { appContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { companiesOf } from "@/lib/services/members";
import { Toaster } from "@/components/ui";

export const metadata: Metadata = INSTALLABLE;

async function CompanyName() {
  const { company } = await appContext();
  return <>{company.name}</>;
}

async function Account() {
  const { user, company } = await appContext();
  const companies = await companiesOf(await getBaseDb(), user.id);
  return <AccountMenu email={user.email} companies={companies.map((c) => ({ id: c.id, name: c.name }))} current={company.id} />;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Toaster>
    <AppShell
      company={<Suspense fallback={<span className="text-muted">Loading</span>}><CompanyName /></Suspense>}
      account={<Suspense fallback={<span className="size-control-md" />}><Account /></Suspense>}
    >
      {children}
    </AppShell>
    <Suspense fallback={null}><IdleGuard /></Suspense>
    </Toaster>
  );
}
