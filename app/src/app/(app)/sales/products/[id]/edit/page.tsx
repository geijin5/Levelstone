import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { listItemsFull } from "@/lib/services/sales";
import { Missing, NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ItemForm } from "../../item-form";
import { itemAccounts } from "../../item-data";
import { StockPanel } from "../../stock-panel";
import { getSalesTaxSettings } from "@/lib/services/sales-tax";

export const metadata: Metadata = { title: "Edit product or service" };

async function Form({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company }, { id }] = await Promise.all([appContext(), params]);
  const back = { href: "/sales/products", label: "Products and services" };
  if (!isUuid(id)) return <Missing what="product or service" back={back} />;
  if (!can(company.role, "write")) return <NoAccess what="change products and services" back={back} />;
  const items = await listItemsFull(db, company.id, { includeInactive: true });
  const i = items.find((x) => x.id === id);
  const [a, tax] = await Promise.all([itemAccounts(db, company.id, i?.income_account_id ?? null), getSalesTaxSettings(db, company.id)]);
  if (!i) return <Missing what="product or service" back={back} />;
  if (i.item_type !== "service" && i.item_type !== "non_inventory" && i.item_type !== "inventory") return <Missing what="product or service" title="This type can't be edited yet" back={back} body="Bundles arrive in a later release." />;
  return (
    <>
      <PageHeader title={`Edit ${i.name}`} />
      <PageBody className="flex flex-col gap-8">
        {i.item_type === "inventory" && <StockPanel itemId={i.id} />}
        <ItemForm
          id={i.id}
          initial={{
            itemType: i.item_type, name: i.name, sku: i.sku ?? "",
            sells: !!i.income_account_id, salesDescription: i.sales_description ?? "", priceCents: i.unit_price_cents != null ? Number(i.unit_price_cents) : null, incomeAccountId: i.income_account_id ?? "",
            buys: !!i.expense_account_id, purchaseDescription: i.purchase_description ?? "", costCents: i.purchase_cost_cents != null ? Number(i.purchase_cost_cents) : null, expenseAccountId: i.expense_account_id ?? "",
            reorderPoint: i.reorder_point != null ? String(Number(i.reorder_point)) : "", reorderQty: i.reorder_qty != null ? String(Number(i.reorder_qty)) : "",
            taxable: i.taxable,
          }}
          {...a}
          salesTax={tax.enabled}
        />
      </PageBody>
    </>
  );
}

export default function EditItemPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<PageBody><TableSkeleton rows={6} /></PageBody>}><Form {...props} /></Suspense>;
}
