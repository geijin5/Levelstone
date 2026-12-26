import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { listLocations } from "@/lib/services/locations";
import { seasonal } from "@/lib/services/sales-insights";
import { Card, Table, TBody, Td, Th, THead, Tr, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "This year against last" };
type SP = Promise<{ year?: string; at?: string }>;

const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function Change({ now, then }: { now: number; then: number }) {
  if (!then) return <span className="text-muted">{now ? "new" : "—"}</span>;
  const p = Math.round(((now - then) / Math.abs(then)) * 100);
  return <span className={cn("num", p > 0 ? "text-success" : p < 0 ? "text-danger" : "text-muted")}>{p > 0 ? "+" : ""}{p}%</span>;
}

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const thisYear = Number(today.slice(0, 4));
  const year = Number(sp.year) >= thisYear - 10 && Number(sp.year) <= thisYear ? Number(sp.year) : thisYear;
  const locations = await listLocations(db, company.id);
  const at = locations.some((l) => l.id === sp.at) ? sp.at! : null;
  const s = await seasonal(db, company.id, { year, today, locationId: at });
  const current = year === thisYear;
  const curMonth = current ? Number(today.slice(5, 7)) : 13;
  const sum = (k: "this_cents" | "last_cents") => s.months.reduce((t, m) => t + m[k], 0);
  // the year so far against the same days last year
  const lastSoFar = current ? s.months.filter((m) => m.month < curMonth).reduce((t, m) => t + m.last_cents, 0) + (s.months[curMonth - 1]?.last_same_days_cents ?? 0) : sum("last_cents");
  const max = Math.max(1, ...s.months.flatMap((m) => [m.this_cents, m.last_cents]));
  const href = (p: { year?: number; at?: string | null }) => {
    const q = new URLSearchParams({ year: String(p.year ?? year) });
    const a = p.at === undefined ? at : p.at;
    if (a) q.set("at", a);
    return `/reports/seasonal?${q}`;
  };
  const pill = (label: string, target: string, on: boolean) => (
    <Link key={target} href={target} aria-current={on ? "page" : undefined} className={cn("rounded-md px-3 py-1.5 text-sm", on ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{label}</Link>
  );
  const busiest = [...s.months].sort((a, b) => b.last_cents - a.last_cents)[0];

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <nav aria-label="Year" className="flex flex-wrap gap-1">{[thisYear, thisYear - 1, thisYear - 2].map((y) => pill(`${y} against ${y - 1}`, href({ year: y }), y === year))}</nav>
        {locations.length > 0 && <nav aria-label="Which shop" className="flex flex-wrap gap-1">{pill("All shops", href({ at: null }), !at)}{locations.map((l) => pill(l.name, href({ at: l.id }), at === l.id))}</nav>}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card title={current ? `${year} so far` : String(year)}><p className="num text-2xl font-semibold">{money(sum("this_cents"))}</p><p className="text-xs text-muted">to {formatDate(s.through.this)}</p></Card>
        <Card title={current ? `${year - 1}, same days` : String(year - 1)}><p className="num text-2xl font-semibold">{money(lastSoFar)}</p><p className="text-xs text-muted">to {formatDate(s.through.last)}</p></Card>
        <Card title="Change"><p className="text-2xl font-semibold"><Change now={sum("this_cents")} then={lastSoFar} /></p><p className="text-xs text-muted">{current ? "against the same days last year" : "for the whole year"}</p></Card>
      </div>
      {current && busiest.last_cents > 0 && <p className="text-sm text-muted">Last year’s busiest month was {MONTHS[busiest.month - 1]}, at {money(busiest.last_cents)}. Plan orders and hours with it in mind.</p>}
      <section aria-labelledby="h-months" className="flex flex-col gap-2">
        <h2 id="h-months" className="text-base font-semibold">Month by month</h2>
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <caption className="sr-only">Sales income by month, {year} against {year - 1}</caption>
            <THead><tr><Th>Month</Th><Th numeric>{year - 1}</Th><Th numeric>{year}</Th><Th numeric>Change</Th><Th className="hidden w-1/3 md:table-cell"><span className="sr-only">Chart</span></Th></tr></THead>
            <TBody>
              {s.months.map((m) => {
                const future = m.month > curMonth;
                const partial = m.month === curMonth && m.last_same_days_cents != null;
                return (
                  <Tr key={m.month}>
                    <Td>{MONTHS[m.month - 1]}{partial && <span className="block text-xs text-muted">so far; {money(m.last_same_days_cents!)} by this day last year</span>}</Td>
                    <Td numeric className="text-muted">{money(m.last_cents)}</Td>
                    <Td numeric className="font-semibold">{future ? <span className="font-normal text-muted">—</span> : money(m.this_cents)}</Td>
                    <Td numeric>{future ? "" : <Change now={m.this_cents} then={partial ? m.last_same_days_cents! : m.last_cents} />}</Td>
                    <Td className="hidden md:table-cell">
                      <div aria-hidden className="flex flex-col gap-0.5">
                        <div className="h-2 rounded-sm bg-border-strong" style={{ width: `${(Math.max(0, m.last_cents) / max) * 100}%` }} />
                        {!future && <div className="h-2 rounded-sm bg-accent" style={{ width: `${(Math.max(0, m.this_cents) / max) * 100}%` }} />}
                      </div>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        </div>
        <p className="flex items-center gap-4 text-xs text-muted"><span className="flex items-center gap-1"><span aria-hidden className="size-2.5 rounded-sm bg-border-strong" />{year - 1}</span><span className="flex items-center gap-1"><span aria-hidden className="size-2.5 rounded-sm bg-accent" />{year}</span></p>
      </section>
      {!at && s.shops.length > 1 && (
        <section aria-labelledby="h-shops" className="flex flex-col gap-2">
          <h2 id="h-shops" className="text-base font-semibold">By shop{current ? ", year so far" : ""}</h2>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <THead><tr><Th>Shop</Th><Th numeric>{year - 1}</Th><Th numeric>{year}</Th><Th numeric>Change</Th></tr></THead>
              <TBody>{s.shops.map((x) => (
                <Tr key={x.location_id ?? "none"}><Td>{x.name}</Td><Td numeric className="text-muted">{money(x.last_cents)}</Td><Td numeric className="font-semibold">{money(x.this_cents)}</Td><Td numeric><Change now={x.this_cents} then={x.last_cents} /></Td></Tr>
              ))}</TBody>
            </Table>
          </div>
        </section>
      )}
      <p className="text-sm text-muted">Sales income from your books (income accounts, after refunds), on the date of each sale. A shop’s figures need its transactions tagged with a location; see <Link href="/settings/locations" className="text-accent underline underline-offset-2">Locations</Link>.</p>
    </div>
  );
}

export default function SeasonalPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="This year against last" description="Sales month by month, against the same time last year" />
      <PageBody><Suspense fallback={<TableSkeleton />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
