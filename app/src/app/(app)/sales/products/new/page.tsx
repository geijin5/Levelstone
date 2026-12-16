import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ItemForm } from "../item-form";
import { itemAccounts } from "../item-data";
import { getSalesTaxSettings } from "@/lib/services/sales-tax";

export const metadata: Metadata = { title: "New product or service" };

async function Form() {
  const { db, company, today } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="add products and services" back={{ href: "/sales/products", label: "Products and services" }} />;
  const [a, tax] = await Promise.all([itemAccounts(db, company.id), getSalesTaxSettings(db, company.id)]);
  const service = a.incomeAccounts.find((x) => x.name === "Service income")?.id ?? a.incomeAccounts[0]?.id ?? "";
  return (
    <PageBody>
      <ItemForm
        id={null}
        initial={{ itemType: "service", name: "", sku: "", sells: true, salesDescription: "", priceCents: null, incomeAccountId: service, buys: false, purchaseDescription: "", costCents: null, expenseAccountId: "" }}
        {...a}
        today={today}
        salesTax={tax.enabled}
      />
    </PageBody>
  );
}

export default function NewItemPage() {
  return (
    <>
      <PageHeader title="New product or service" />
      <Suspense fallback={<PageBody><TableSkeleton rows={6} /></PageBody>}><Form /></Suspense>
    </>
  );
}
