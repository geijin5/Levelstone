import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { listLocations } from "@/lib/services/locations";
import { listStock } from "@/lib/services/stock";
import { ScanStation } from "./scan-station";

export const metadata: Metadata = { title: "Scan stock" };

async function Loaded() {
  const { db, company } = await appContext();
  if (!can(company.role, "shop")) return <NoAccess what="change stock" back={{ href: "/stock", label: "Stock" }} />;
  const [locations, items] = await Promise.all([listLocations(db, company.id), listStock(db, company.id)]);
  return <ScanStation locations={locations.map((l) => ({ id: l.id, name: l.name }))} items={items.map((i) => ({ value: i.id, label: i.name }))} canEdit={can(company.role, "write")} />;
}

export default function ScanPage() {
  return (
    <>
      <PageHeader title="Scan stock" description="Scan a label or a box to add it, take it out or count it" />
      <PageBody><Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded /></Suspense></PageBody>
    </>
  );
}
