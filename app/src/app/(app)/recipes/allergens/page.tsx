import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { listRecipes } from "@/lib/services/recipes";
import { EmptyState } from "@/components/ui";
import { PrintButton } from "@/components/app/print-button";
import { AllergenTable } from "@/components/app/allergen-table";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Allergen chart" };

async function Chart() {
  const { db, company, today } = await appContext();
  const rows = await listRecipes(db, company.id);
  if (!rows.length) return <EmptyState title="No recipe cards yet" body="Add cards in Recipes and mark what’s in each; this chart fills itself in." action={<Link href="/recipes" className="text-accent underline">Recipes</Link>} />;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="text-sm text-muted">Print it for the wall, or show it to a customer. ● contains, ◐ may contain (shared scoops, toppings or machines).</p>
        <PrintButton />
      </div>
      <div className="hidden print:block">
        <h1 className="text-xl font-semibold">{company.name}: allergens</h1>
        <p className="text-xs">● contains · ◐ may contain (shared scoops, toppings or machines) · Updated {today}. Ask us if you have an allergy.</p>
      </div>
      <AllergenTable rows={rows} />
    </div>
  );
}

export default function AllergensPage() {
  return (
    <>
      <div className="print:hidden"><PageHeader title="Allergen chart" description="What’s in every item on the menu." /></div>
      <PageBody><Suspense fallback={<TableSkeleton rows={8} />}><Chart /></Suspense></PageBody>
    </>
  );
}
