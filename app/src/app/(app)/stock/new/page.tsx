import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { listLocations } from "@/lib/services/locations";
import { buyFromPlaces } from "@/lib/services/stock";
import { ItemForm } from "../item-form";

export const metadata: Metadata = { title: "New stock item" };
type SP = Promise<{ code?: string }>;

async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="add stock items" back={{ href: "/stock", label: "Stock" }} />;
  const [{ code }, locations, places] = await Promise.all([searchParams, listLocations(db, company.id), buyFromPlaces(db, company.id)]);
  return <ItemForm code={code?.slice(0, 48)} places={places} locations={locations.map((l) => ({ id: l.id, name: l.name }))} />;
}

export default function NewStockItem({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="New stock item" />
      <PageBody><Suspense><Loaded searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
