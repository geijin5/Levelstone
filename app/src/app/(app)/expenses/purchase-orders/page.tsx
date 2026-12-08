import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listPurchaseOrders, lowStock } from "@/lib/services/purchase-orders";
import { Amount, Banner, EmptyState, Table, TBody, Td, Th, THead, Tr, buttonStyles, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ExpensesTabs } from "../tabs";

export const metadata: Metadata = { title: "Purchase orders" };
type SP = Promise<{ show?: string }>;

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company }, sp] = await Promise.all([appContext(), searchParams]);
  const which = sp.show === "closed" ? "closed" : "open";
  const [rows, low] = await Promise.all([listPurchaseOrders(db, company.id, which), lowStock(db, company.id)]);
  const canWrite = can(company.role, "write");
  const tab = (key: "open" | "closed", label: string) => (
    <Link href={key === "closed" ? "/expenses/purchase-orders?show=closed" : "/expenses/purchase-orders"} aria-current={which === key ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm", which === key ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{label}</Link>
  );
  return (
    <div className="flex max-w-5xl flex-col gap-4">
      {low.length > 0 && (
        <Banner tone="warning" title={`${low.length === 1 ? `${low[0].name} is` : `${low.length} products are`} running low`}>
          {low.map((i) => `${i.name} (${i.qty.toLocaleString("en-US", { maximumFractionDigits: 4 })} on hand)`).join(", ")}.{" "}
          {canWrite && <Link href="/expenses/purchase-orders/new?low=1" className="font-semibold underline underline-offset-2">Order them</Link>}
        </Banner>
      )}
      <nav aria-label="Which orders" className="flex gap-1">{tab("open", "Open")}{tab("closed", "Received or closed")}</nav>
      {rows.length === 0 ? (
        <EmptyState icon={<ClipboardList />} title={which === "open" ? "No open purchase orders" : "Nothing received or closed yet"}
          body="A purchase order is what you ask a vendor for. It doesn’t touch your books until the goods arrive and you turn it into a bill."
          action={canWrite && which === "open" ? <Link href="/expenses/purchase-orders/new" className={buttonStyles()}>New purchase order</Link> : undefined} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-bg">
          <Table>
            <caption className="sr-only">{which === "open" ? "Open purchase orders" : "Received or closed purchase orders"}</caption>
            <THead><tr><Th>Number</Th><Th>Date</Th><Th>Vendor</Th><Th className="hidden sm:table-cell">Needed by</Th><Th numeric>Total</Th></tr></THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.id}>
                  <Td><Link href={`/expenses/purchase-orders/${r.id}`} className="text-accent underline-offset-2 hover:underline">PO {r.doc_number}</Link></Td>
                  <Td>{formatDate(r.txn_date)}</Td>
                  <Td>{r.vendor}</Td>
                  <Td className="hidden sm:table-cell">{r.expected_date ? formatDate(r.expected_date) : <span className="text-muted">—</span>}</Td>
                  <Td numeric><Amount cents={r.total_cents} /></Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export default function PurchaseOrdersPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Purchase orders" description="What you’ve ordered from vendors and haven’t received yet"
        actions={<Link href="/expenses/purchase-orders/new" className={buttonStyles()}>New purchase order</Link>} />
      <PageBody className="flex flex-col gap-5">
        <ExpensesTabs current="purchase-orders" />
        <Suspense fallback={<TableSkeleton rows={5} />}><Body searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
