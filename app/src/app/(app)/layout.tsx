import { Suspense } from "react";
import { AppShell } from "@/components/app/app-shell";
import { appContext } from "@/lib/context";

async function CompanyName() {
  const { company } = await appContext();
  return <>{company.name}</>;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell company={<Suspense fallback={<span className="text-muted">Loading</span>}><CompanyName /></Suspense>}>
      {children}
    </AppShell>
  );
}
