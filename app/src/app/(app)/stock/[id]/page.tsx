import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Pencil, Printer } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { listLocations } from "@/lib/services/locations";
import { buyFromPlaces, listStock, stockHistory } from "@/lib/services/stock";
import { Banner, Card, Table, TBody, Td, Th, THead, Tr, buttonStyles, cn } from "@/components/ui";
import { Missing } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ItemForm } from "../item-form";
import { AdjustStock, Barcodes, ItemActive } from "./controls";

export const metadata: Metadata = { title: "Stock item" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; edit?: string }> };
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
const KIND: Record<string, string> = { received: "Added", used: "Taken out", sold: "Sold", returned: "Refunded", count: "Count", waste: "Thrown out", moved: "Moved" };
const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: c % 1 ? 3 : 2 });

async function Detail({ params, searchParams }: Props) {
  const [{ db, company }, { id }, sp] = await Promise.all([appContext(), params, searchParams]);
  const back = { href: "/stock", label: "Stock" };
  if (!isUuid(id)) return <Missing what="stock item" back={back} />;
  const [item] = await listStock(db, company.id, { id });
  if (!item) return <Missing what="stock item" back={back} />;
  const [history, locations] = await Promise.all([stockHistory(db, company.id, id), listLocations(db, company.id)]);
  const canWrite = can(company.role, "write");
  const locs = locations.map((l) => ({ id: l.id, name: l.name }));
  const where = (lid: string | null) => (lid ? locations.find((l) => l.id === lid)?.name ?? "Inactive location" : locations.length ? "No shop" : "On hand");
  if (sp.edit === "1" && canWrite) {
    return (
      <>
        <PageHeader title={`Change ${item.name}`} />
        <PageBody><ItemForm id={id} locations={locs} places={await buyFromPlaces(db, company.id)} initial={{
          name: item.name, unit: item.unit, madeHere: item.made_here, reorderAt: item.reorder_at?.toString() ?? "", shelfDays: item.shelf_days?.toString() ?? "",
          buyFrom: item.buy_from ?? "", orderUpTo: item.order_up_to?.toString() ?? "", unitCost: item.unit_cost_cents != null ? (item.unit_cost_cents / 100).toString() : "",
        }} /></PageBody>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={item.name}
        description={`${item.made_here ? "Labelled here" : "Bought with a barcode"} · counted in ${item.unit}`}
        actions={canWrite && <>
          <ItemActive id={id} name={item.name} active={item.is_active} />
          <Link href={`/stock/${id}?edit=1`} className={buttonStyles({ variant: "secondary" })}><Pencil aria-hidden className="size-4" />Edit</Link>
          {item.codes.length > 0 && <Link href={`/stock/labels?item=${id}`} className={buttonStyles({ variant: item.made_here ? "primary" : "secondary" })}><Printer aria-hidden className="size-4" />Print labels</Link>}
        </>}
      />
      <PageBody className="flex max-w-5xl flex-col gap-6">
        {sp.saved === "1" && <Banner tone="success" title={`${item.name} added`}>{item.made_here ? "Print its labels next, and stick one on each." : "Scan it whenever some comes in or goes out."}</Banner>}
        {!item.is_active && <Banner tone="warning" title="This item is inactive">It’s hidden from the stock list and scans of it are refused.</Banner>}
        <div className="grid gap-4 sm:grid-cols-3">
          <Card title="On hand">
            <p className={cn("num text-xl font-bold", item.on_hand <= 0 && "text-danger")}>{fmt(item.on_hand)} <span className="text-sm font-normal text-muted">{item.unit}</span></p>
            {item.low && <p className="mt-1 text-sm font-semibold text-warning">Running low (at or under {fmt(item.reorder_at!)})</p>}
            {locations.length > 0 && item.by_location.length > 0 && <ul className="mt-2 text-sm text-muted">{item.by_location.map((b) => <li key={b.location_id ?? "none"}>{where(b.location_id)}: {fmt(b.qty)}</li>)}</ul>}
            {(item.unit_cost_cents != null || item.buy_from) && (
              <p className="mt-2 text-sm text-muted">{[item.unit_cost_cents != null && `${money(item.unit_cost_cents)} per ${item.unit}`, item.buy_from && `from ${item.buy_from}`].filter(Boolean).join(" · ")}</p>
            )}
          </Card>
          <Card title="Barcodes" className="sm:col-span-2"><Barcodes itemId={id} madeHere={item.made_here} codes={item.codes} canWrite={canWrite} /></Card>
        </div>
        {can(company.role, "shop") && <Card title="Change the count"><AdjustStock itemId={id} unit={item.unit} locations={locs} /></Card>}
        <section aria-labelledby="h-history" className="flex flex-col gap-2">
          <h2 id="h-history" className="text-base font-semibold">History</h2>
          {history.length === 0 ? <p className="text-sm text-muted">Nothing yet.</p> : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <caption className="sr-only">Changes to {item.name}</caption>
                <THead><tr><Th>When</Th><Th>What</Th><Th numeric>Change</Th>{locations.length > 0 && <Th className="hidden sm:table-cell">Shop</Th>}<Th className="hidden md:table-cell">Note</Th></tr></THead>
                <TBody>
                  {history.map((h) => (
                    <Tr key={h.id}>
                      <Td className="num whitespace-nowrap text-sm"><LocalTime iso={h.occurred_at} tz={company.timezone} /></Td>
                      <Td>{h.kind === "moved" ? (h.qty < 0 ? `Moved to ${h.other_location ?? "another shop"}` : `Moved from ${h.other_location ?? "another shop"}`) : KIND[h.kind] ?? h.kind}<span className="block text-xs text-muted">{h.source === "square" ? "Square" : h.source === "scan" ? "Scanned" : "Typed"}</span></Td>
                      <Td numeric className={h.qty < 0 ? "text-danger" : "text-success"}>{h.qty > 0 ? "+" : ""}{fmt(h.qty)}</Td>
                      {locations.length > 0 && <Td className="hidden sm:table-cell">{h.location ?? "—"}</Td>}
                      <Td className="hidden max-w-80 truncate text-sm text-muted md:table-cell" title={h.note ?? undefined}>{h.note}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </section>
      </PageBody>
    </>
  );
}

function LocalTime({ iso, tz }: { iso: string; tz: string }) {
  const d = new Date(iso);
  return <time dateTime={d.toISOString()}>{d.toLocaleString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz || "UTC" })}</time>;
}

export default function StockItemPage(props: Props) {
  return <Suspense fallback={<PageBody><TableSkeleton /></PageBody>}><Detail {...props} /></Suspense>;
}
