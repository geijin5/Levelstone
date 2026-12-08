import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listVendors } from "@/lib/services/purchases";
import { listItemsFull } from "@/lib/services/sales";
import { lowStock } from "@/lib/services/purchase-orders";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { PoForm, type PoLineValue } from "./po-form";

export const metadata: Metadata = { title: "New purchase order" };
type SP = Promise<{ low?: string; vendor?: string }>;

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const back = { href: "/expenses/purchase-orders", label: "Purchase orders" };
  if (!can(company.role, "write")) return <NoAccess what="make purchase orders" back={back} />;
  const [vendors, items, low] = await Promise.all([listVendors(db, company.id, { today }), listItemsFull(db, company.id), sp.low ? lowStock(db, company.id) : Promise.resolve([])]);
  const products = items.filter((i) => i.expense_account_id && (i.item_type === "inventory" || i.item_type === "non_inventory")).map((i) => ({ id: i.id, name: i.name, costCents: i.purchase_cost_cents != null ? Number(i.purchase_cost_cents) : null, reorderQty: i.reorder_qty }));
  // "Order them" from a low-stock warning: the usual quantity of each, from the vendor most of them came from
  const lines: PoLineValue[] = low.map((i) => ({ itemId: i.id, qty: String(i.reorder_qty), rateCents: i.cost_cents != null ? Number(i.cost_cents) : null }));
  const counts = new Map<string, number>();
  for (const i of low) if (i.vendor_id) counts.set(i.vendor_id, (counts.get(i.vendor_id) ?? 0) + 1);
  const vendor = sp.vendor ?? [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  return <PoForm vendors={vendors.map((v) => ({ id: v.id, name: v.display_name }))} products={products} today={today} initialVendor={vendor} initialLines={lines} />;
}

export default function NewPoPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="New purchase order" description="What you’re ordering. Nothing posts to your books until you receive it." />
      <PageBody><Suspense fallback={<TableSkeleton rows={4} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
