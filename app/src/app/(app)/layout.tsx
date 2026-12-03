import { Suspense } from "react";
import { AppShell } from "@/components/app/app-shell";
import { AccountMenu } from "@/components/app/account-menu";
import { appContext } from "@/lib/context";
import { Toaster } from "@/components/ui";

async function CompanyName() {
  const { company } = await appContext();
  return <>{company.name}</>;
}

async function Account() {
  const { user } = await appContext();
  return <AccountMenu email={user.email} />;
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
    </Toaster>
  );
}
