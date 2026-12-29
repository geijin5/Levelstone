import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { recipeCategories } from "@/lib/services/recipes";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { RecipeForm } from "../recipe-form";

export const metadata: Metadata = { title: "New recipe card" };

async function Body() {
  const { db, company } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="adding recipe cards" back={{ href: "/recipes", label: "Recipes" }} />;
  return <RecipeForm id={null} categories={await recipeCategories(db, company.id)}
    initial={{ name: "", category: "", size: "", ingredients: "", steps: "", notes: "", allergens: [], mayContain: [] }} />;
}

export default function NewRecipePage() {
  return (
    <>
      <PageHeader title="New recipe card" />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense></PageBody>
    </>
  );
}
