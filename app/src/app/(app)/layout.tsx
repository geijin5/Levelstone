import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/app/app-shell";
import { AccountMenu } from "@/components/app/account-menu";
import { IdleGuard } from "@/components/app/idle-guard";
import { INSTALLABLE } from "@/lib/pwa";
import { appContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { companiesOf } from "@/lib/services/members";
import { currentUser } from "@/lib/auth/session";
import { userDb } from "@/lib/db/core";
import { getCompany } from "@/lib/services/company";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { COMPANY_COOKIE } from "@/lib/context";
import { Toaster } from "@/components/ui";

export const metadata: Metadata = INSTALLABLE;

async function CompanyName() {
  const { company } = await appContext();
  return <>{company.name}</>;
}

async function Account() {
  const { user, company } = await appContext();
  const companies = await companiesOf(await getBaseDb(), user.id);
  return <AccountMenu email={user.email} companies={companies.map((c) => ({ id: c.id, name: c.name }))} current={company.id} staff={company.role === "staff"} />;
}

/** whether the menu should be shop staff's short one. Never throws: the pages do the real checks */
async function isStaff(): Promise<boolean> {
  try {
    await connection(); // a database read, at request time only
    const user = await currentUser();
    if (!user) return false;
    const company = await getCompany(userDb(await getBaseDb(), user.id), (await cookies()).get(COMPANY_COOKIE)?.value ?? null);
    return company?.role === "staff";
  } catch {
    return false;
  }
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Toaster>
    <AppShell
      staff={isStaff()}
      company={<Suspense fallback={<span className="text-muted">Loading</span>}><CompanyName /></Suspense>}
      account={<Suspense fallback={<span className="size-control-md" />}><Account /></Suspense>}
    >
      {children}
    </AppShell>
    <Suspense fallback={null}><IdleGuard /></Suspense>
    </Toaster>
  );
}
