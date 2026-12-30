import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { labelCards } from "@/lib/services/recipes";
import { EmptyState, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { TakeHomeLabels } from "./take-home-labels";

export const metadata: Metadata = { title: "Take-home labels" };

async function Loaded() {
  const { db, company, today } = await appContext();
  const cards = await labelCards(db, company.id);
  if (!cards.length) return <EmptyState title="No recipe cards yet" body="Each flavor’s label comes from its recipe card: the name, allergens and ingredients. Add a card for each flavor first." action={<Link href="/recipes/new" className={buttonStyles()}>Add a card</Link>} />;
  const a = (await db.query<{ city: string | null; region: string | null }>(`select address->>'city' as city, address->>'region' as region from companies where id = $1`, [company.id])).rows[0];
  const place = [a?.city, a?.region].filter(Boolean).join(", ");
  return <TakeHomeLabels cards={cards} today={today} maker={`Made by ${company.name.replace(/\.$/, "")}${place ? `, ${place}` : ""}`} canEdit={can(company.role, "write")} />;
}

export default function TakeHomeLabelsPage() {
  return (
    <>
      <PageHeader title="Take-home labels" description={<>Labels for pints and quarts: the flavor, ingredients, allergens and dates, for your Nelko printer. <Link href="/stock/labels" className="underline">Barcode labels</Link></>} />
      <PageBody><Suspense><Loaded /></Suspense></PageBody>
    </>
  );
}
