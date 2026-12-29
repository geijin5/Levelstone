import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { getRecipe } from "@/lib/services/recipes";
import { costableStock, recipeCost } from "@/lib/services/recipe-costs";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { NoAccess } from "@/components/app/missing";
import { CostForm } from "./cost-form";

export const metadata: Metadata = { title: "Recipe cost" };
const money = (c: number | null) => (c == null ? "" : (c / 100).toFixed(2));
const qty = (n: number) => {
  if (n >= 1 || Number.isInteger(n)) return String(n);
  const d = Math.round(1 / n);
  return Math.abs(1 / d - n) < 1e-6 ? `1/${d}` : String(n);
};

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company }, { id }] = await Promise.all([appContext(), params]);
  if (!can(company.role, "write")) return <NoAccess what="recipe costs" />;
  if (!isUuid(id)) notFound();
  const r = await getRecipe(db, company.id, id);
  if (!r) notFound();
  const [c, stock] = await Promise.all([recipeCost(db, company.id, id), costableStock(db, company.id)]);
  return (
    <>
      <Link href={`/recipes/${id}`} className="mb-4 inline-block text-sm text-accent underline">Back to {r.name}</Link>
      <CostForm id={id} stock={stock} price={money(c.price_cents)}
        initial={c.lines.map((l) => ({ stockItemId: l.stock_item_id ?? "", name: l.from === "own" ? l.name : "", qty: qty(l.qty), unit: l.unit ?? "", unitCost: l.from === "own" ? money(l.unit_cost_cents) : "" }))} />
    </>
  );
}

export default function RecipeCostPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <>
      <PageHeader title="What it costs to make" description="Each thing that goes in, from Stock or on its own, and what it sells for. Staff don’t see this." />
      <PageBody><Suspense fallback={<TableSkeleton rows={5} />}><Body params={params} /></Suspense></PageBody>
    </>
  );
}
