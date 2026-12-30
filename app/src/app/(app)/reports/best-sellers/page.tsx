import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { TrendingUp } from "lucide-react";
import { appContext } from "@/lib/context";
import { listLocations } from "@/lib/services/locations";
import { stockSquareState } from "@/lib/services/stock-square";
import { addOnsByItem, bestSellers, type SellerRow } from "@/lib/services/sales-insights";
import { Banner, Card, EmptyState, Table, TBody, Td, Th, THead, Tr, buttonStyles, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Best sellers" };
type SP = Promise<{ period?: string; at?: string; busy?: string }>;

const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: Math.abs(c) >= 100_000 ? 0 : 2 });
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const hourName = (h: number) => (h === 0 ? "12a" : h < 12 ? `${h}a` : h === 12 ? "12p" : `${h - 12}p`);
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

const PERIODS = [
  { key: "7", label: "Last 7 days" }, { key: "30", label: "Last 30 days" }, { key: "90", label: "Last 90 days" },
  { key: "month", label: "This month" }, { key: "last-month", label: "Last month" },
] as const;
function range(key: string, today: string): { from: string; to: string } {
  if (key === "month") return { from: `${today.slice(0, 7)}-01`, to: today };
  if (key === "last-month") { const end = shift(`${today.slice(0, 7)}-01`, -1); return { from: `${end.slice(0, 7)}-01`, to: end }; }
  const n = key === "7" ? 7 : key === "90" ? 90 : 30;
  return { from: shift(today, -(n - 1)), to: today };
}

function Sellers({ rows, title, caption }: { rows: SellerRow[]; title: string; caption: string }) {
  const anyProfit = rows.some((r) => r.profit_cents != null);
  return (
    <section aria-labelledby={`h-${title}`} className="flex flex-col gap-2">
      <h2 id={`h-${title}`} className="text-base font-semibold">{title}</h2>
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <caption className="sr-only">{caption}</caption>
          <THead><tr><Th className="w-10">#</Th><Th>Item</Th><Th numeric>Sold</Th><Th numeric>Sales</Th>{anyProfit && <Th numeric className="hidden sm:table-cell">Left after stock</Th>}</tr></THead>
          <TBody>
            {rows.map((r, i) => (
              <Tr key={`${r.name}|${r.option_name}`}>
                <Td className="text-muted">{i + 1}</Td>
                <Td className="max-w-64"><span className="font-semibold">{r.name}</span>{r.option_name && <span className="text-muted"> · {r.option_name}</span>}</Td>
                <Td numeric>{fmt(r.qty)}</Td>
                <Td numeric>{money(r.gross_cents)}</Td>
                {anyProfit && <Td numeric className="hidden sm:table-cell">{r.profit_cents != null ? money(r.profit_cents) : <span className="text-muted">—</span>}</Td>}
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
    </section>
  );
}

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const period = PERIODS.some((p) => p.key === sp.period) ? sp.period! : "30";
  const [locations, square] = await Promise.all([listLocations(db, company.id), stockSquareState(db, company.id)]);
  const at = locations.some((l) => l.id === sp.at) ? sp.at! : null;
  const { from, to } = range(period, today);
  const q = { from, to, tz: company.timezone || "UTC", locationId: at };
  const [b, pairs] = await Promise.all([bestSellers(db, company.id, q), addOnsByItem(db, company.id, q)]);
  const busy = sp.busy === "orders" ? "orders" : "sales";
  const href = (p: { period?: string; at?: string | null; busy?: string }) => {
    const q = new URLSearchParams({ period: p.period ?? period });
    const a = p.at === undefined ? at : p.at;
    if (a) q.set("at", a);
    if ((p.busy ?? busy) === "orders") q.set("busy", "orders");
    return `/reports/best-sellers?${q}`;
  };
  const pill = (label: string, target: string, current: boolean) => (
    <Link key={target} href={target} aria-current={current ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm", current ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{label}</Link>
  );
  const needsSignIn = square.connections.some((c) => c.orders_error === "scopes");
  const items = b.items.filter((i) => i.kind === "item"), addons = b.items.filter((i) => i.kind === "addon");
  const hours = b.grid.map((g) => g.hour);
  const [h0, h1] = hours.length ? [Math.min(...hours), Math.max(...hours)] : [0, -1];
  const cell = new Map(b.grid.map((g) => [`${g.dow}:${g.hour}`, g]));
  // how many of each weekday the period has, for "orders an hour, on average"
  const weekdays = DAYS.map((_, d) => { let n = 0; for (let x = from; x <= to; x = shift(x, 1)) if ((new Date(`${x}T12:00:00Z`).getUTCDay() + 6) % 7 === d) n++; return n; });
  const perHour = (g: { dow: number; orders: number }) => (weekdays[g.dow] ? g.orders / weekdays[g.dow] : 0);
  const value = (g: { dow: number; orders: number; gross_cents: number }) => (busy === "orders" ? perHour(g) : g.gross_cents);
  const peak = Math.max(busy === "orders" ? 0.01 : 1, ...b.grid.map(value));
  const ordersPeak = b.grid.length ? b.grid.reduce((m, g) => (perHour(g) > perHour(m) ? g : m)) : null;
  const byDay = DAYS.map((_, d) => b.grid.filter((g) => g.dow === d).reduce((t, g) => t + g.gross_cents, 0));
  const best = b.grid.length ? b.grid.reduce((m, g) => (g.gross_cents > m.gross_cents ? g : m)) : null;

  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <nav aria-label="Period" className="flex flex-wrap gap-1">{PERIODS.map((p) => pill(p.label, href({ period: p.key }), p.key === period))}</nav>
        {locations.length > 1 && <nav aria-label="Which shop" className="flex flex-wrap gap-1">{pill("All shops", href({ at: null }), !at)}{locations.map((l) => pill(l.name, href({ at: l.id }), at === l.id))}</nav>}
        <p className="text-sm text-muted">{formatDate(from)} to {formatDate(to)}</p>
      </div>
      {square.connections.length === 0 ? (
        <EmptyState icon={<TrendingUp />} title="Connect Square to see what sells" body="Best sellers come from Square’s item sales. Connect Square in Banking, and the last 90 days are read in." action={<Link href="/banking/connections" className={buttonStyles()}>Connect Square</Link>} />
      ) : needsSignIn ? (
        <Banner tone="warning" title="Square needs you to sign in again for item sales">Best sellers can’t be read until you do. <Link href="/stock/square" className="font-semibold underline underline-offset-2">Open Square sales</Link></Banner>
      ) : b.items.length === 0 ? (
        <EmptyState icon={<TrendingUp />} title="No item sales in these dates" body={b.since ? `Square sales are here from ${formatDate(b.since)}. Try a longer period.` : "Square’s item sales are read when you open Stock and every morning. The first read brings in the last 90 days."} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card title="Sales"><p className="num text-2xl font-semibold">{money(b.total.gross_cents)}</p><p className="text-xs text-muted">before discounts and tax</p></Card>
            <Card title="Orders"><p className="num text-2xl font-semibold">{b.total.orders.toLocaleString("en-US")}</p><p className="text-xs text-muted">{fmt(b.total.orders / b.total.days)} a day</p></Card>
            <Card title="Average order"><p className="num text-2xl font-semibold">{money(b.total.orders ? Math.round(b.total.gross_cents / b.total.orders) : 0)}</p></Card>
          </div>
          {!at && b.shops.length > 1 && (
            <section aria-labelledby="h-shops" className="flex flex-col gap-2">
              <h2 id="h-shops" className="text-base font-semibold">By shop</h2>
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table>
                  <THead><tr><Th>Shop</Th><Th numeric>Orders</Th><Th numeric>Sales</Th><Th numeric>Share</Th></tr></THead>
                  <TBody>{b.shops.map((s) => (
                    <Tr key={s.location_id ?? "none"}><Td>{s.name ?? "No shop set"}</Td><Td numeric>{s.orders.toLocaleString("en-US")}</Td><Td numeric>{money(s.gross_cents)}</Td><Td numeric>{b.total.gross_cents ? `${Math.round((s.gross_cents / b.total.gross_cents) * 100)}%` : "—"}</Td></Tr>
                  ))}</TBody>
                </Table>
              </div>
            </section>
          )}
          <div className="grid gap-6 lg:grid-cols-2">
            <Sellers rows={items.slice(0, 25)} title="Top items" caption="Items ranked by sales" />
            {addons.length > 0 && <Sellers rows={addons.slice(0, 15)} title="Top add-ons" caption="Add-ons ranked by sales" />}
          </div>
          {pairs.length > 0 && (
            <section aria-labelledby="h-pairs" className="flex flex-col gap-2">
              <h2 id="h-pairs" className="text-base font-semibold">Add-ons with each item</h2>
              <p className="text-sm text-muted">How often each item gets an add-on, what the add-ons bring in with it, and the ones added most.</p>
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table>
                  <caption className="sr-only">Add-ons by the item they were added to</caption>
                  <THead><tr><Th>Item</Th><Th numeric>Sold</Th><Th numeric>With an add-on</Th><Th numeric>Add-on sales</Th><Th className="hidden md:table-cell">Added most</Th></tr></THead>
                  <TBody>
                    {pairs.map((p) => (
                      <Tr key={p.name}>
                        <Td className="max-w-56 font-semibold">{p.name}</Td>
                        <Td numeric>{p.lines.toLocaleString("en-US")}</Td>
                        <Td numeric>{Math.round((p.with_addon / p.lines) * 100)}%</Td>
                        <Td numeric>{money(p.addon_cents)}</Td>
                        <Td className="hidden md:table-cell">{p.top.map((t) => `${t.name} (${t.times})`).join(", ")}</Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              </div>
            </section>
          )}
          <section aria-labelledby="h-busy" className="flex flex-col gap-2">
            <h2 id="h-busy" className="text-base font-semibold">Busy times</h2>
            <nav aria-label="Busy times show" className="flex flex-wrap gap-1">{pill("Sales", href({ busy: "sales" }), busy === "sales")}{pill("Orders an hour", href({ busy: "orders" }), busy === "orders")}</nav>
            {busy === "sales"
              ? best && <p className="text-sm text-muted">Busiest: {DAYS[best.dow]}s around {hourName(best.hour)}. Darker squares sold more, in {company.timezone || "UTC"} time.</p>
              : ordersPeak && <p className="text-sm text-muted">The average number of orders in each hour on that day of the week, for planning who works when. Busiest: {DAYS[ordersPeak.dow]}s at {hourName(ordersPeak.hour)}, about {fmt(Math.round(perHour(ordersPeak) * 10) / 10)} orders.</p>}
            <div className="overflow-x-auto rounded-lg border border-border p-3">
              <table className="border-separate border-spacing-0.5 text-xs">
                <caption className="sr-only">Sales by day of the week and hour</caption>
                <thead><tr><th scope="col"><span className="sr-only">Day</span></th>{Array.from({ length: h1 - h0 + 1 }, (_, i) => <th key={i} scope="col" className="px-0.5 font-normal text-muted">{hourName(h0 + i)}</th>)}<th scope="col" className="pl-2 text-right font-normal text-muted">{busy === "orders" ? "Orders" : "Day total"}</th></tr></thead>
                <tbody>
                  {DAYS.map((d, dow) => (
                    <tr key={d}>
                      <th scope="row" className="pr-2 text-left font-normal text-muted">{d}</th>
                      {Array.from({ length: h1 - h0 + 1 }, (_, i) => {
                        const g = cell.get(`${dow}:${h0 + i}`);
                        const share = g ? value(g) / peak : 0;
                        const avg = g ? Math.round(perHour(g) * 10) / 10 : 0;
                        return (
                          <td key={i} className="relative size-7 min-w-7 rounded-sm bg-surface-sunken" title={g ? `${d} ${hourName(h0 + i)}: ${money(g.gross_cents)}, ${g.orders} orders (${fmt(avg)} on an average ${d})` : undefined}>
                            {g && <span aria-hidden className="absolute inset-0 rounded-sm bg-accent" style={{ opacity: 0.15 + share * 0.85 }} />}
                            {g && (busy === "orders"
                              ? <span className={cn("num relative block text-center text-[10px] leading-7", share > 0.6 ? "text-on-accent" : "text-fg")}>{avg < 10 ? avg.toFixed(1) : Math.round(avg)}</span>
                              : <span className="sr-only">{money(g.gross_cents)}</span>)}
                          </td>
                        );
                      })}
                      <td className="num pl-2 text-right">{busy === "orders" ? `${fmt(weekdays[dow] ? Math.round((b.grid.filter((g) => g.dow === dow).reduce((t, g) => t + g.orders, 0) / weekdays[dow]) * 10) / 10 : 0)} a day` : money(byDay[dow])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <p className="text-sm text-muted">From Square’s item sales{b.since ? `, kept from ${formatDate(b.since)}` : ""}. Refunds that name an item come off it. “Left after stock” needs the item linked in Stock with costs on what it uses; see <Link href="/stock/profit" className="text-accent underline underline-offset-2">profit per item</Link>.</p>
        </>
      )}
    </div>
  );
}

export default function BestSellersPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Best sellers" description="What sells most, at which shop, and when you’re busiest" />
      <PageBody><Suspense fallback={<TableSkeleton />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
