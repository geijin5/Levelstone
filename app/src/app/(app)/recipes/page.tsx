import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { BookOpen, Plus, TableProperties } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listRecipes } from "@/lib/services/recipes";
import { EmptyState, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { RecipeList } from "./recipe-list";
import { CardsFromStock } from "./recipe-controls";

export const metadata: Metadata = { title: "Recipes" };

async function Body() {
  const { db, company } = await appContext();
  const owner = can(company.role, "write");
  const rows = await listRecipes(db, company.id, { all: owner });
  if (!rows.length) {
    return (
      <EmptyState title="Recipe cards for every drink and sundae" icon={<BookOpen aria-hidden />}
        body="How each one is made, with a photo, so everyone makes it the same way. Mark what’s in it and the allergen chart fills itself in."
        action={owner ? <div className="flex flex-wrap justify-center gap-2"><Link href="/recipes/new" className={buttonStyles()}><Plus aria-hidden className="size-4" />New card</Link><CardsFromStock /></div> : undefined} />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {owner && <div className="flex flex-wrap gap-2"><CardsFromStock /></div>}
      <RecipeList rows={rows} owner={owner} />
    </div>
  );
}

async function Actions() {
  const { company } = await appContext();
  return (
    <div className="flex flex-wrap gap-2">
      <Link href="/recipes/allergens" className={buttonStyles({ variant: "secondary" })}><TableProperties aria-hidden className="size-4" />Allergen chart</Link>
      {company.role !== "staff" && <Link href="/recipes/costs" className={buttonStyles({ variant: "secondary" })}>Costs and margins</Link>}
      {can(company.role, "write") && <Link href="/recipes/new" className={buttonStyles()}><Plus aria-hidden className="size-4" />New card</Link>}
    </div>
  );
}

export default function RecipesPage() {
  return (
    <>
      <PageHeader title="Recipes" description="How each drink and sundae is made, and what’s in it." actions={<Suspense fallback={null}><Actions /></Suspense>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense></PageBody>
    </>
  );
}
