import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { appUrl } from "@/lib/auth/session";
import { listLocations } from "@/lib/services/locations";
import { menuSettings } from "@/lib/services/stock-menu";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { MenuSetup } from "./menu-setup";

export const metadata: Metadata = { title: "Website menu" };

async function Body() {
  const { db, company } = await appContext();
  const [settings, locations] = await Promise.all([menuSettings(db, company.id), listLocations(db, company.id)]);
  return <MenuSetup settings={settings} locations={locations.map((l) => ({ id: l.id, name: l.name }))} origin={appUrl()} canWrite={can(company.role, "write")} />;
}

export default function MenuPage() {
  return (
    <>
      <PageHeader title="Website menu" description="Your own website shows each flavor as available or sold out, straight from Stock" />
      <PageBody><Suspense fallback={<TableSkeleton />}><Body /></Suspense></PageBody>
    </>
  );
}
