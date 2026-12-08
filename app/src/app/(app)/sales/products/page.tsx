import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Package } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { listItemsFull } from "@/lib/services/sales";
import { stockSummary } from "@/lib/services/inventory";
import { Amount, Banner, EmptyState, Input, Table, TBody, Td, Th, THead, Tr, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ItemMenu } from "./item-menu";

export const metadata: Metadata = { title: "Products and services" };
type SP = Promise<{ q?: string; inactive?: string; saved?: string }>;
const TYPE: Record<string, string> = { service: "Service", non_inventory: "Non-inventory", inventory: "Inventory", bundle: "Bundle" };

/** S19: what you sell and buy, with prices and the accounts they post to */
async function ItemList({ searchParams }: { searchParams: SP }) {
  const { db, company } = await appContext();
  const { q, inactive, saved } = await searchParams;
  const [rows, stock] = await Promise.all([listItemsFull(db, company.id, { q, includeInactive: inactive === "1" }), stockSummary(db, company.id)]);
  const canWrite = can(company.role, "write");
  const savedName = isUuid(saved) ? rows.find((r) => r.id === saved)?.name : null;
  if (rows.length === 0) {
    return q ? (
      <EmptyState title={`Nothing matches “${q}”`} body="Search by name or SKU." action={<Link href="/sales/products" className={buttonStyles({ variant: "secondary" })}>Clear search</Link>} />
    ) : (
      <EmptyState icon={<Package />} title="No products or services yet" body="Add what you sell once, with its price, and pick it on every invoice." action={canWrite ? <Link href="/sales/products/new" className={buttonStyles()}>Add a product or service</Link> : undefined} />
    );
  }
  const isLow = (i: (typeof rows)[number]) => i.item_type === "inventory" && i.reorder_point != null && (stock.get(i.id)?.qty ?? 0) <= Number(i.reorder_point);
  const low = rows.filter((i) => i.is_active && isLow(i));
  return (
    <div className="flex flex-col gap-4">
      {savedName && <Banner tone="success" title={`${savedName} saved`} />}
      {low.length > 0 && (
        <Banner tone="warning" title={`${low.length === 1 ? `${low[0].name} is` : `${low.length} products are`} at or below the reorder point`}>
          {low.map((i) => i.name).join(", ")}.{" "}
          {canWrite && <Link href="/expenses/purchase-orders/new?low=1" className="font-semibold underline underline-offset-2">Order more</Link>}
        </Banner>
      )}
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <caption className="sr-only">Products and services</caption>
          <THead><tr><Th>Name</Th><Th>SKU</Th><Th>Type</Th><Th>Sales description</Th><Th numeric>Price</Th><Th numeric>On hand</Th><Th>Income account</Th>{canWrite && <Th><span className="sr-only">Actions</span></Th>}</tr></THead>
          <TBody>
            {rows.map((i) => (
              <Tr key={i.id}>
                <Td className="max-w-64 font-semibold">
                  {canWrite ? <Link href={`/sales/products/${i.id}/edit`} className="block truncate text-accent underline-offset-2 hover:underline" title={i.name}>{i.name}</Link> : <span className="block truncate" title={i.name}>{i.name}</span>}
                  {!i.is_active && <span className="text-xs font-normal text-muted">Inactive</span>}
                </Td>
                <Td className="text-muted">{i.sku}</Td>
                <Td>{TYPE[i.item_type] ?? i.item_type}</Td>
                <Td className="max-w-72 truncate text-muted" title={i.sales_description ?? undefined}>{i.sales_description}</Td>
                <Td numeric>{i.unit_price_cents != null ? <Amount cents={Number(i.unit_price_cents)} /> : <span className="text-muted">—</span>}</Td>
                <Td numeric>{stock.has(i.id) ? <span className={stock.get(i.id)!.qty <= 0 ? "text-danger" : ""}>{stock.get(i.id)!.qty.toLocaleString("en-US", { maximumFractionDigits: 4 })}{isLow(i) && <span className="ml-1 rounded bg-warning-subtle px-1.5 py-0.5 text-xs font-semibold text-warning">Low</span>}</span> : <span className="text-muted">—</span>}</Td>
                <Td className="max-w-48 truncate">{i.income_account ?? <span className="text-muted">Not sold</span>}</Td>
                {canWrite && <Td className="text-right"><ItemMenu id={i.id} name={i.name} active={i.is_active} /></Td>}
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
    </div>
  );
}

async function Filters({ searchParams }: { searchParams: SP }) {
  const { q, inactive } = await searchParams;
  const on = inactive === "1";
  const href = `/sales/products?${new URLSearchParams({ ...(q ? { q } : {}), ...(on ? {} : { inactive: "1" }) })}`;
  return (
    <>
      <div className="w-full max-w-sm"><Input id="pq" name="q" placeholder="Search by name or SKU" defaultValue={q} /></div>
      {on && <input type="hidden" name="inactive" value="1" />}
      <Link href={href} className="text-sm text-accent underline underline-offset-2">{on ? "Hide inactive" : "Show inactive"}</Link>
    </>
  );
}

export default function ProductsPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Products and services" description="What you sell and buy, priced once" actions={<><Link href="/settings/import?kind=products" className={buttonStyles({ variant: "secondary" })}>Import</Link><Link href="/sales/products/new" className={buttonStyles()}>New product or service</Link></>} />
      <PageBody className="flex flex-col gap-4">
        <form role="search" className="flex flex-wrap items-center gap-4">
          <label htmlFor="pq" className="sr-only">Search products and services</label>
          <Suspense fallback={<div className="w-full max-w-sm"><Input id="pq" name="q" placeholder="Search by name or SKU" /></div>}><Filters searchParams={searchParams} /></Suspense>
        </form>
        <Suspense fallback={<TableSkeleton />}><ItemList searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
