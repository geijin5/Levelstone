import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { CircleDollarSign } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listStock } from "@/lib/services/stock";
import { itemProfits, type ItemProfit } from "@/lib/services/sales-insights";
import { Banner, EmptyState, Table, TBody, Td, Th, THead, Tr, buttonStyles, cn } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { CostInput } from "./cost-input";

export const metadata: Metadata = { title: "Profit per item" };
const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const pct = (m: number) => `${Math.round(m * 100)}%`;
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

function Rows({ rows }: { rows: ItemProfit[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <Table>
        <THead><tr><Th>Square item</Th><Th numeric>Price</Th><Th numeric>Stock it uses</Th><Th numeric>Left over</Th><Th numeric className="hidden sm:table-cell">Margin</Th></tr></THead>
        <TBody>
          {rows.map((r) => (
            <Tr key={`${r.connection_id}:${r.object_id}`}>
              <Td className="max-w-72">
                <span className="font-semibold">{r.name}</span>{r.option_name && <span className="text-muted"> · {r.option_name}</span>}
                <span className="block text-xs text-muted">
                  {r.uses.length === 0 ? <>Not linked to stock. <Link href="/stock/square" className="text-accent underline underline-offset-2">Link it</Link></>
                    : r.uses.map((u) => `${fmt(u.per_sale)} ${u.unit} ${u.name}${u.unit_cost_cents == null ? " (no cost yet)" : ""}`).join(" + ")}
                </span>
              </Td>
              <Td numeric>{r.price_cents != null ? money(r.price_cents) : <span className="text-muted">Varies</span>}</Td>
              <Td numeric>{r.cost_cents != null ? money(r.cost_cents) : <span className="text-muted">—</span>}</Td>
              <Td numeric className={cn("font-semibold", r.profit_cents != null && r.profit_cents < 0 && "text-danger")}>{r.profit_cents != null ? money(r.profit_cents) : <span className="font-normal text-muted">—</span>}</Td>
              <Td numeric className={cn("hidden sm:table-cell", r.margin != null && r.margin < 0.5 && "text-warning")}>{r.margin != null ? pct(r.margin) : "—"}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

async function Body() {
  const { db, company } = await appContext();
  const [profits, stock] = await Promise.all([itemProfits(db, company.id), listStock(db, company.id)]);
  const canWrite = can(company.role, "write");
  const items = profits.filter((p) => p.kind === "variation"), addons = profits.filter((p) => p.kind === "modifier");
  const missing = stock.filter((s) => s.unit_cost_cents == null && profits.some((p) => p.uses.some((u) => u.name === s.name)));
  const linkedAddons = addons.filter((a) => a.uses.length);
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      {profits.length === 0 ? (
        <EmptyState icon={<CircleDollarSign />} title="No Square items yet"
          body="Read your items from Square and link each one to the stock it uses up. Then add what each stock item costs, and this shows what every sale leaves you."
          action={<Link href="/stock/square" className={buttonStyles()}>Open Square sales</Link>} />
      ) : (
        <>
          {missing.length > 0 && (
            <Banner tone="info" title={`Add a cost for ${missing.length === 1 ? missing[0].name : `${missing.length} stock items`} to see every profit`}>
              Type them in below: what one {missing[0].unit} of {missing[0].name} costs you.
            </Banner>
          )}
          <section aria-labelledby="h-items" className="flex flex-col gap-2">
            <h2 id="h-items" className="text-base font-semibold">Items</h2>
            <Rows rows={items} />
          </section>
          {linkedAddons.length > 0 && (
            <section aria-labelledby="h-addons" className="flex flex-col gap-2">
              <h2 id="h-addons" className="text-base font-semibold">Add-ons</h2>
              <Rows rows={linkedAddons} />
            </section>
          )}
          <p className="text-sm"><Link href="/stock/prices" className="text-accent underline">Price check</Link>: what to charge to keep your margin when a cost goes up.</p>
          <p className="text-sm text-muted">Left over is the price less the stock each sale uses up, before card fees, cups, lids, wages and rent. Prices come from Square; an item with a price you set at the register shows “Varies”.</p>
        </>
      )}
      <section aria-labelledby="h-costs" className="flex flex-col gap-2">
        <h2 id="h-costs" className="text-base font-semibold">What your stock costs</h2>
        <p className="text-sm text-muted">For one of each, in the unit you count it in. A $48 case of 24 cans is $2.00 a can.</p>
        {stock.length === 0 ? <p className="text-sm text-muted">No stock items yet.</p> : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <THead><tr><Th>Stock item</Th><Th numeric>Cost of one</Th></tr></THead>
              <TBody>
                {stock.map((s) => (
                  <Tr key={s.id}>
                    <Td><Link href={`/stock/${s.id}`} className="font-semibold text-accent underline-offset-2 hover:underline">{s.name}</Link><span className="block text-xs text-muted">per {s.unit}</span></Td>
                    <Td numeric>{canWrite ? <CostInput id={s.id} name={s.name} cents={s.unit_cost_cents} /> : s.unit_cost_cents != null ? money(s.unit_cost_cents) : "—"}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}

export default function ProfitPage() {
  return (
    <>
      <PageHeader title="Profit per item" description="What each Square item leaves you after the stock it uses" />
      <PageBody><Suspense fallback={<TableSkeleton />}><Body /></Suspense></PageBody>
    </>
  );
}
