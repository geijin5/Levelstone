import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { getRecipe, recipeCategories } from "@/lib/services/recipes";
import type { Allergen } from "@/lib/allergens";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { RecipeForm } from "../../recipe-form";

export const metadata: Metadata = { title: "Edit recipe card" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company }, { id }] = await Promise.all([appContext(), params]);
  if (!can(company.role, "write")) return <NoAccess what="changing recipe cards" back={{ href: "/recipes", label: "Recipes" }} />;
  if (!isUuid(id)) notFound();
  const [r, categories] = await Promise.all([getRecipe(db, company.id, id), recipeCategories(db, company.id)]);
  if (!r) notFound();
  return <RecipeForm id={r.id} categories={categories} initial={{
    name: r.name, category: r.category, size: r.size ?? "", ingredients: r.ingredients ?? "", steps: r.steps ?? "", notes: r.notes ?? "",
    allergens: r.allergens as Allergen[], mayContain: r.may_contain as Allergen[],
  }} />;
}

export default function EditRecipePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <>
      <PageHeader title="Edit recipe card" />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body params={params} /></Suspense></PageBody>
    </>
  );
}
