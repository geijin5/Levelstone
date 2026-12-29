import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { listRecipes } from "@/lib/services/recipes";
import { ALLERGENS } from "@/lib/allergens";
import { EmptyState } from "@/components/ui";
import { PrintButton } from "@/components/app/print-button";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Allergen chart" };

async function Chart() {
  const { db, company, today } = await appContext();
  const rows = await listRecipes(db, company.id);
  if (!rows.length) return <EmptyState title="No recipe cards yet" body="Add cards in Recipes and mark what’s in each; this chart fills itself in." action={<Link href="/recipes" className="text-accent underline">Recipes</Link>} />;
  const used = ALLERGENS.filter((a) => rows.some((r) => r.allergens.includes(a.key) || r.may_contain.includes(a.key)));
  const cols = used.length ? used : ALLERGENS.slice(0, 9);
  const groups = [...new Set(rows.map((r) => r.category))];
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
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm print:text-xs">
          <caption className="sr-only">Allergens in each item: contains, may contain, or none</caption>
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className="sticky left-0 bg-surface py-2 pr-3 text-left font-semibold">Item</th>
              {cols.map((a) => <th key={a.key} scope="col" className="px-1.5 py-2 text-center font-medium">{a.label}</th>)}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g}>
              <tr><th scope="rowgroup" colSpan={cols.length + 1} className="pt-4 pb-1 text-left text-xs font-semibold uppercase tracking-wide text-muted">{g}</th></tr>
              {rows.filter((r) => r.category === g).map((r) => (
                <tr key={r.id} className="border-b border-border">
                  <th scope="row" className="sticky left-0 bg-surface py-1.5 pr-3 text-left font-normal">{r.name}</th>
                  {cols.map((a) => {
                    const c = r.allergens.includes(a.key), m = r.may_contain.includes(a.key);
                    return <td key={a.key} className="px-1.5 py-1.5 text-center">
                      {c ? <span aria-label="contains" className="font-semibold">●</span> : m ? <span aria-label="may contain">◐</span> : <span className="sr-only">no</span>}
                    </td>;
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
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
