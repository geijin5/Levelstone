import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { itemProfits } from "@/lib/services/sales-insights";
import { listStock } from "@/lib/services/stock";
import { EmptyState, buttonStyles } from "@/components/ui";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { PriceCheck } from "./price-check";

export const metadata: Metadata = { title: "Price check" };

async function Body() {
  const { db, company } = await appContext();
  if (!can(company.role, "read")) return <NoAccess what="prices" />;
  const [rows, stock] = await Promise.all([itemProfits(db, company.id), listStock(db, company.id)]);
  const items = rows.filter((r) => r.uses.length);
  if (!items.some((r) => r.price_cents != null && r.cost_cents != null)) {
    return <EmptyState title="Nothing to check yet" body="Link your Square items to the stock they use, and give each stock item a cost. Then this shows what to charge to keep your margin."
      action={<Link href="/stock/profit" className={buttonStyles()}>Profit per item</Link>} />;
  }
  const used = new Set(items.flatMap((r) => r.uses.map((u) => u.name)));
  return <PriceCheck rows={items} stockNames={stock.filter((s) => used.has(s.name)).map((s) => s.name)} />;
}

export default function PricesPage() {
  return (
    <>
      <PageHeader title="Price check" description="When a supplier raises a price, see what to charge to keep your margin, before you change it in Square." />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense></PageBody>
    </>
  );
}
