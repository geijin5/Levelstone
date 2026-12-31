import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { BellRing, Boxes, ListChecks, CircleDollarSign, Globe, Printer, ScanLine, ShoppingCart, TrendingUp, CalendarRange, Tags, FileText } from "lucide-react";
import { NotStaff } from "@/components/app/app-shell";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listLocations } from "@/lib/services/locations";
import { listStock } from "@/lib/services/stock";
import { stockSquareState } from "@/lib/services/stock-square";
import { Banner, EmptyState, Table, TBody, Td, Th, THead, Tr, buttonStyles, cn } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { SyncOnOpen } from "./sync-on-open";

export const metadata: Metadata = { title: "Stock" };
type SP = Promise<{ inactive?: string }>;
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

async function StockList({ searchParams }: { searchParams: SP }) {
  const { db, company } = await appContext();
  const { inactive } = await searchParams;
  const [rows, locations, square] = await Promise.all([listStock(db, company.id, { includeInactive: inactive === "1" }), listLocations(db, company.id), stockSquareState(db, company.id)]);
  const canWrite = can(company.role, "write");
  const locName = new Map(locations.map((l) => [l.id, l.name]));
  const low = rows.filter((r) => r.low);
  const linked = square.items.some((i) => i.links.length);
  const needsSignIn = square.connections.some((c) => c.orders_error === "scopes");
  if (!rows.length) {
    return (
      <EmptyState icon={<Boxes />} title="Nothing in stock yet"
        body="Add what you keep: things you label yourself, like ice cream and loaded tea, and things you buy with a barcode, like cones, Red Bull and syrups."
        action={canWrite ? <Link href="/stock/new" className={buttonStyles()}>Add an item</Link> : undefined} />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {linked && <SyncOnOpen />}
      {needsSignIn && <Banner tone="warning" title="Square needs you to sign in again for item sales">Stock can’t take sales off until you do. <Link href="/stock/square" className="font-semibold underline underline-offset-2">Open Square sales</Link></Banner>}
      {low.length > 0 && <Banner tone="warning" title={low.length === 1 ? `${low[0].name} is running low` : `${low.length} items are running low`}>{low.map((r) => r.name).join(", ")}. <Link href="/stock/shopping" className="font-semibold underline underline-offset-2">Open the shopping list</Link></Banner>}
      {!linked && square.connections.length > 0 && canWrite && (
        <Banner tone="info" title="Let Square sales take stock off">Link your Square items to what they use up, and every sale counts down here. <Link href="/stock/square" className="font-semibold underline underline-offset-2">Link Square items</Link></Banner>
      )}
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <caption className="sr-only">Stock on hand</caption>
          <THead><tr><Th>Item</Th><Th numeric>On hand</Th>{locations.length > 0 && <Th className="hidden md:table-cell">By shop</Th>}<Th numeric className="hidden sm:table-cell">Reorder at</Th><Th className="hidden lg:table-cell">Barcode</Th></tr></THead>
          <TBody>
            {rows.map((r) => (
              <Tr key={r.id}>
                <Td className="max-w-64">
                  <Link href={`/stock/${r.id}`} className="block truncate font-semibold text-accent underline-offset-2 hover:underline">{r.name}</Link>
                  <span className="text-xs text-muted">{r.made_here ? "Labelled here" : "Bought"}{!r.is_active && " · Inactive"}</span>
                </Td>
                <Td numeric>
                  <span className={cn(r.on_hand <= 0 && "text-danger")}>{fmt(r.on_hand)}</span> <span className="text-muted">{r.unit}</span>
                  {r.low && <span className="ml-1 rounded bg-warning-subtle px-1.5 py-0.5 text-xs font-semibold text-warning">Low</span>}
                </Td>
                {locations.length > 0 && (
                  <Td className="hidden text-sm text-muted md:table-cell">
                    {r.by_location.map((b) => `${b.location_id ? locName.get(b.location_id) ?? "Inactive location" : "No shop"} ${fmt(b.qty)}`).join(" · ")}
                  </Td>
                )}
                <Td numeric className="hidden text-muted sm:table-cell">{r.reorder_at != null ? fmt(r.reorder_at) : "—"}</Td>
                <Td className="num hidden text-sm text-muted lg:table-cell">{r.codes[0]?.code ?? "—"}{r.codes.length > 1 && ` +${r.codes.length - 1}`}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
      <Link href={inactive === "1" ? "/stock" : "/stock?inactive=1"} className="self-start text-sm text-accent underline underline-offset-2">{inactive === "1" ? "Hide inactive items" : "Show inactive items"}</Link>
    </div>
  );
}

export default function StockPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader
        title="Stock"
        description="What each shop has on hand, from scans, counts and Square sales"
        actions={<>
          <NotStaff><Link href="/stock/square" className={buttonStyles({ variant: "secondary" })}>Square sales</Link></NotStaff>
          <Link href="/stock/labels" className={buttonStyles({ variant: "secondary" })}><Printer aria-hidden className="size-4" />Print labels</Link>
          <NotStaff><Link href="/stock/new" className={buttonStyles({ variant: "secondary" })}>New item</Link></NotStaff>
          <Link href="/stock/scan" className={buttonStyles()}><ScanLine aria-hidden className="size-4" />Scan</Link>
        </>}
      />
      <PageBody className="flex flex-col gap-4">
        <nav aria-label="More for stock" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <Link href="/stock/shopping" className="flex items-center gap-1.5 text-accent underline-offset-2 hover:underline"><ShoppingCart aria-hidden className="size-4" />Shopping list</Link>
          <Link href="/stock/count" className="flex items-center gap-1.5 text-accent underline-offset-2 hover:underline"><ListChecks aria-hidden className="size-4" />Weekly count</Link>
          <NotStaff>
          <Link href="/stock/profit" className="flex items-center gap-1.5 text-accent underline-offset-2 hover:underline"><CircleDollarSign aria-hidden className="size-4" />Profit per item</Link>
          <Link href="/stock/prices" className="flex items-center gap-1.5 text-accent underline-offset-2 hover:underline"><Tags aria-hidden className="size-4" />Price check</Link>
          <Link href="/stock/planner" className="flex items-center gap-1.5 text-accent underline-offset-2 hover:underline"><CalendarRange aria-hidden className="size-4" />Flavor planner</Link>
          <Link href="/reports/best-sellers" className="flex items-center gap-1.5 text-accent underline-offset-2 hover:underline"><TrendingUp aria-hidden className="size-4" />Best sellers</Link>
          <Link href="/stock/menu" className="flex items-center gap-1.5 text-accent underline-offset-2 hover:underline"><Globe aria-hidden className="size-4" />Website menu</Link>
          <Link href="/stock/price-menu" className="flex items-center gap-1.5 text-accent underline-offset-2 hover:underline"><FileText aria-hidden className="size-4" />Price menu</Link>
          </NotStaff>
          <Link href="/stock/alerts" className="flex items-center gap-1.5 text-accent underline-offset-2 hover:underline"><BellRing aria-hidden className="size-4" />Alerts</Link>
        </nav>
        <Suspense fallback={<TableSkeleton />}><StockList searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
