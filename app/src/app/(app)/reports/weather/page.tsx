import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { after } from "next/server";
import { CloudRain, CloudSun, Snowflake, Sun, ThermometerSun } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getBaseDb } from "@/lib/db/client";
import { listLocations } from "@/lib/services/locations";
import { listEvents } from "@/lib/services/local-events";
import { salesWithWeather, syncAllWeather, weatherPlaces, type Band } from "@/lib/services/weather";
import { Banner, Card, EmptyState, Table, TBody, Td, Th, THead, Tr, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { PlaceForm } from "./place-form";

export const metadata: Metadata = { title: "Sales and weather" };
type SP = Promise<{ place?: string; period?: string; setup?: string; all?: string }>;

const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: Math.abs(c) >= 100_000 ? 0 : 2 });
const deg = (n: number | null) => (n == null ? "—" : `${Math.round(n)}°`);
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
const PERIODS = [
  { key: "90", label: "Last 90 days" }, { key: "365", label: "Last 12 months" },
  { key: "summer", label: "This summer" }, { key: "last-summer", label: "Last summer" },
] as const;
function range(key: string, today: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4));
  if (key === "summer") return { from: `${y}-05-01`, to: today < `${y}-09-30` ? today : `${y}-09-30` };
  if (key === "last-summer") return { from: `${y - 1}-05-01`, to: `${y - 1}-09-30` };
  return { from: shift(today, -(key === "90" ? 90 : 365)), to: today };
}
function Icon({ summary, high, rain }: { summary: string | null; high: number | null; rain?: number | null }) {
  const s = (summary ?? "").toLowerCase();
  const cls = "size-5 shrink-0 text-muted";
  if (/snow|sleet|ice|flurr/.test(s)) return <Snowflake aria-hidden className={cls} />;
  if (/rain|shower|storm|drizzle/.test(s) || (rain ?? 0) >= 60) return <CloudRain aria-hidden className={cls} />;
  if (/cloud|overcast|fog/.test(s)) return <CloudSun aria-hidden className={cls} />;
  if ((high ?? 0) >= 85) return <ThermometerSun aria-hidden className={cls} />;
  return <Sun aria-hidden className={cls} />;
}
const vs = (b: Band) => b.vs_usual == null
  ? <span className="text-muted">Not enough days</span>
  : <span className={cn("font-semibold", b.vs_usual >= 0.05 ? "text-success" : b.vs_usual <= -0.05 ? "text-danger" : "")}>{b.vs_usual > 0 ? "+" : ""}{Math.round(b.vs_usual * 100)}%</span>;

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const canEdit = can(company.role, "write");
  const [places, locations] = await Promise.all([weatherPlaces(db, company.id), listLocations(db, company.id)]);
  // keep it fresh without making anyone wait
  after(async () => { await syncAllWeather(await getBaseDb(), { companyId: company.id }); });
  const shops = locations.length ? locations.map((l) => ({ id: l.id as string | null, name: l.name })) : [{ id: null, name: company.name }];

  if (!places.length || sp.setup) {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <p className="text-sm text-muted">See each day’s weather next to that day’s sales, how hot, cold and rainy days compare with a usual day, and what the coming week looks like. Weather comes free from the National Weather Service and NOAA; only the shop’s map point is sent to them.</p>
        {shops.map((s) => {
          const p = places.find((x) => x.location_id === s.id) ?? null;
          return <Card key={s.id ?? "all"} title={s.name}><PlaceForm locationId={s.id} shop={s.name} canEdit={canEdit} current={p && { id: p.id, label: p.label, lat: p.lat, lon: p.lon }} /></Card>;
        })}
        {places.length > 0 && <Link href="/reports/weather" className="text-sm text-accent underline">Back to the report</Link>}
      </div>
    );
  }

  const place = places.find((p) => p.id === sp.place) ?? places[0];
  const period = PERIODS.some((p) => p.key === sp.period) ? sp.period! : "365";
  const { from, to } = range(period, today);
  const [w, events] = await Promise.all([
    salesWithWeather(db, company.id, { placeId: place.id, locationId: place.location_id, from, to, today }),
    listEvents(db, company.id, { from, to }),
  ]);
  const eventsOn = (d: string) => events.filter((e) => e.start_date <= d && e.end_date >= d && (!e.location_id || !place.location_id || e.location_id === place.location_id)).map((e) => e.name);
  const href = (p: { place?: string; period?: string; all?: boolean }) => {
    const q = new URLSearchParams({ place: p.place ?? place.id, period: p.period ?? period });
    if (p.all) q.set("all", "1");
    return `/reports/weather?${q}`;
  };
  const pill = (label: string, target: string, current: boolean) => (
    <Link key={target} href={target} aria-current={current ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm", current ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{label}</Link>
  );
  const shown = sp.all ? w.days : w.days.slice(0, 60);
  const ready = w.days.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {places.length > 1 && <nav aria-label="Shop" className="flex flex-wrap gap-1">{places.map((p) => pill(p.location ?? company.name, href({ place: p.id }), p.id === place.id))}</nav>}
        <nav aria-label="Period" className="flex flex-wrap gap-1">{PERIODS.map((p) => pill(p.label, href({ period: p.key }), p.key === period))}</nav>
        {canEdit && <Link href="/reports/weather?setup=1" className="text-sm text-accent underline">Change where</Link>}
      </div>
      {place.error && <Banner tone="warning" title="Some weather couldn’t be fetched">{place.error}. It’ll try again within a few hours.</Banner>}

      {w.forecast.length > 0 && (
        <section aria-labelledby="h-week" className="flex flex-col gap-2">
          <h2 id="h-week" className="text-base font-semibold">The week ahead</h2>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {w.forecast.map((f) => (
              <li key={f.day} className="flex flex-col gap-1 rounded-lg border border-border p-3">
                <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">{f.day === today ? "Today" : weekday(f.day)}</span><Icon summary={f.summary} high={f.high} rain={f.rain_chance} /></div>
                <span className="text-lg font-semibold">{deg(f.high)}<span className="text-sm font-normal text-muted"> / {deg(f.low)}</span></span>
                <span className="text-xs text-muted">{f.summary}{f.rain_chance ? ` · ${f.rain_chance}% rain` : ""}</span>
                {f.hint && <span className={cn("text-xs font-semibold", f.hint === "busier" ? "text-success" : "text-danger")}>Likely {f.hint} than usual</span>}
                {f.expect_cents != null && <span className="num text-xs">About {money(f.expect_cents)}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!ready ? <EmptyState title="Weather is on its way" body="The first fetch can take a minute. Reload this page shortly." /> : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <section aria-labelledby="h-temp" className="flex flex-col gap-2">
              <h2 id="h-temp" className="text-base font-semibold">Sales by the day’s high</h2>
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table>
                  <caption className="sr-only">Average sales by temperature, compared with a usual day for that day of the week</caption>
                  <THead><tr><Th>High</Th><Th numeric>Days open</Th><Th numeric>Average sales</Th><Th numeric>Against a usual day</Th></tr></THead>
                  <TBody>{w.bands.map((b) => <Tr key={b.key}><Td>{b.label}</Td><Td numeric>{b.days}</Td><Td numeric>{b.days ? money(b.avg_cents) : "—"}</Td><Td numeric>{b.days ? vs(b) : "—"}</Td></Tr>)}</TBody>
                </Table>
              </div>
            </section>
            <section aria-labelledby="h-rain" className="flex flex-col gap-2">
              <h2 id="h-rain" className="text-base font-semibold">Rain</h2>
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table>
                  <caption className="sr-only">Average sales on dry and rainy days</caption>
                  <THead><tr><Th>Days</Th><Th numeric>Days open</Th><Th numeric>Average sales</Th><Th numeric>Against a usual day</Th></tr></THead>
                  <TBody>{[w.rain.dry, w.rain.wet].map((b) => <Tr key={b.key}><Td>{b.label}</Td><Td numeric>{b.days}</Td><Td numeric>{b.days ? money(b.avg_cents) : "—"}</Td><Td numeric>{b.days ? vs(b) : "—"}</Td></Tr>)}</TBody>
                </Table>
              </div>
              <p className="text-xs text-muted">The week ahead’s “About” is a usual day for that day of the week, moved up or down by what days with that weather have done, rounded to the dollar. It shows once there are 30 days of sales with weather. “Against a usual day” compares each day with your average for that day of the week, so busy weekends don’t get credited to the weather. Days with no sales are left out.</p>
            </section>
          </div>

          <section aria-labelledby="h-days" className="flex flex-col gap-2">
            <h2 id="h-days" className="text-base font-semibold">Day by day</h2>
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <caption className="sr-only">Each day’s weather and sales</caption>
                <THead><tr><Th>Day</Th><Th>Weather</Th><Th numeric>High / low</Th><Th numeric className="hidden sm:table-cell">Rain</Th><Th numeric>Sales</Th></tr></THead>
                <TBody>
                  {shown.map((d) => (
                    <Tr key={d.day}>
                      <Td className="whitespace-nowrap">{weekday(d.day)} {formatDate(d.day)}</Td>
                      <Td><span className="flex items-center gap-2"><Icon summary={d.summary ?? (d.precip != null && d.precip >= 0.1 ? "Rain" : null)} high={d.high} />{d.summary ?? (d.precip != null && d.precip >= 0.1 ? "Rain" : "")}</span>{eventsOn(d.day).length > 0 && <span className="block text-xs font-semibold text-accent">{eventsOn(d.day).join(", ")}</span>}</Td>
                      <Td numeric className="whitespace-nowrap">{deg(d.high)} / {deg(d.low)}</Td>
                      <Td numeric className="hidden sm:table-cell">{d.precip == null ? "—" : `${d.precip.toFixed(2)}"`}</Td>
                      <Td numeric>{d.cents ? money(d.cents) : <span className="text-muted">—</span>}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            </div>
            {!sp.all && w.days.length > shown.length && <Link href={href({ all: true })} className="self-start text-sm text-accent underline">Show all {w.days.length} days</Link>}
          </section>
        </>
      )}
      <p className="text-xs text-muted">Weather near {place.label}: daily records from NOAA, recent days and the forecast from the National Weather Service{place.synced_at ? `, updated ${new Date(place.synced_at).toLocaleString("en-US", { timeZone: company.timezone || "UTC", dateStyle: "medium", timeStyle: "short" })}` : ""}. Sales are income in your books for {place.location ?? "the whole business"}.</p>
    </div>
  );
}

export default function WeatherPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Sales and weather" description="How the weather changes your sales, and what this week’s forecast means for business." />
      <PageBody><Suspense fallback={<TableSkeleton rows={8} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
