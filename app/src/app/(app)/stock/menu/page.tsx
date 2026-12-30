import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { appUrl } from "@/lib/auth/session";
import { listLocations } from "@/lib/services/locations";
import { menuSettings } from "@/lib/services/stock-menu";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { MenuSetup } from "./menu-setup";
import { FeatureCard } from "./feature-card";
import { BoardsCard } from "./boards-card";
import { listBoards } from "@/lib/services/menu-boards";

export const metadata: Metadata = { title: "Website menu" };

async function Body({ searchParams }: { searchParams: Promise<{ feature?: string }> }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const [settings, locations, boards] = await Promise.all([menuSettings(db, company.id), listLocations(db, company.id), listBoards(db, company.id)]);
  const shops = locations.filter((l) => l.is_active).map((l) => l.name);
  return (
    <div className="flex flex-col gap-6">
      <FeatureCard feature={settings.feature} suggest={sp.feature?.slice(0, 60) ?? null} business={company.name} shops={shops} today={today} canWrite={can(company.role, "write")} live={settings.enabled} />
      <BoardsCard boards={boards} shops={locations.filter((l) => l.is_active).map((l) => ({ id: l.id, name: l.name }))} origin={appUrl()} canWrite={can(company.role, "write")} menuItems={settings.items.filter((i) => i.on_menu).length} today={today} />
      <MenuSetup settings={settings} locations={locations.map((l) => ({ id: l.id, name: l.name }))} origin={appUrl()} canWrite={can(company.role, "write")} />
    </div>
  );
}

export default function MenuPage({ searchParams }: { searchParams: Promise<{ feature?: string }> }) {
  return (
    <>
      <PageHeader title="Website menu" description="Your own website shows each flavor as available or sold out, straight from Stock" />
      <PageBody><Suspense fallback={<TableSkeleton />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
