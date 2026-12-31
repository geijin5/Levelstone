import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listLocations } from "@/lib/services/locations";
import { EVENT_KINDS, eventSales, listEvents, type LocalEvent } from "@/lib/services/local-events";
import { Card, EmptyState, Table, TBody, Td, Th, THead, Tr, cn, formatDate, formatMoney } from "@/components/ui";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { EventForm, type EventValues } from "./event-form";
import { EventControls } from "./event-row";

export const metadata: Metadata = { title: "Events calendar" };
type SP = Promise<{ year?: string }>;
const addDays = (s: string, n: number) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const when = (e: LocalEvent) => {
  const wd = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short" });
  return e.end_date === e.start_date ? `${wd(e.start_date)} ${formatDate(e.start_date)}` : `${wd(e.start_date)} ${formatDate(e.start_date)} to ${wd(e.end_date)} ${formatDate(e.end_date)}`;
};
const values = (e: LocalEvent): EventValues => ({ name: e.name, startDate: e.start_date, endDate: e.end_date === e.start_date ? "" : e.end_date, locationId: e.location_id ?? "", kind: e.kind, notes: e.notes ?? "", yearly: e.yearly });

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  if (company.role === "staff") return <NoAccess what="the events calendar" />;
  const year = /^\d{4}$/.test(sp.year ?? "") ? Number(sp.year) : Number(today.slice(0, 4));
  const [locations, upcoming, past] = await Promise.all([
    listLocations(db, company.id),
    listEvents(db, company.id, { from: today, to: addDays(today, 400) }),
    listEvents(db, company.id, { from: `${year}-01-01`, to: `${year}-12-31` }).then((l) => l.filter((e) => e.start_date < today)),
  ]);
  const sales = await eventSales(db, company.id, past, today);
  const shops = locations.filter((l) => l.is_active).map((l) => ({ id: l.id, name: l.name }));
  const write = can(company.role, "write");
  // yearly events from last year not on this year's calendar yet
  const lastYear = (await listEvents(db, company.id, { from: addDays(today, -365), to: addDays(today, -1) })).filter((e) => e.yearly);
  const missing = lastYear.filter((e) => !upcoming.some((u) => u.name.toLowerCase() === e.name.toLowerCase()) && !past.some((p) => p.name.toLowerCase() === e.name.toLowerCase() && p.start_date > e.start_date));
  const pill = (y: number) => (
    <Link key={y} href={`/reports/events?year=${y}`} aria-current={y === year ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm", y === year ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{y}</Link>
  );
  const pct = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <div className="flex min-w-0 flex-col gap-6">
        <section aria-labelledby="h-up" className="flex flex-col gap-2">
          <h2 id="h-up" className="text-base font-semibold">Coming up</h2>
          {missing.length > 0 && write && (
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-accent-subtle p-3 text-sm">
              <p>Every year, but not on the calendar yet:</p>
              <ul className="flex flex-col gap-2">{missing.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2"><span><strong>{e.name}</strong> was {when(e)}</span>
                  <EventControls id={e.id} name={e.name} initial={values(e)} shops={shops} past /></li>
              ))}</ul>
            </div>
          )}
          {!upcoming.length ? <EmptyState title="Nothing on the calendar" body="Add the fairs, parades, school days and big games that bring people downtown, or keep them home. They show on Home the week before, and next to your sales afterwards." /> : (
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border" aria-label="Coming up">
              {upcoming.map((e) => (
                <li key={e.id} className="flex flex-wrap items-start justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="font-semibold">{e.name}</p>
                    <p className="text-sm">{when(e)}</p>
                    <p className="text-xs text-muted">{EVENT_KINDS[e.kind]}{e.location ? ` · near ${e.location}` : ""}{e.yearly ? " · every year" : ""}</p>
                    {e.notes && <p className="mt-1 text-sm whitespace-pre-wrap">{e.notes}</p>}
                  </div>
                  {write && <EventControls id={e.id} name={e.name} initial={values(e)} shops={shops} past={false} />}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="h-past" className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="h-past" className="text-base font-semibold">How they went</h2>
            <nav aria-label="Year" className="flex gap-1">{[year - 1, year, ...(year < Number(today.slice(0, 4)) ? [year + 1] : [])].map(pill)}</nav>
          </div>
          {!past.length ? <p className="text-sm text-muted">No past events in {year}.</p> : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <caption className="sr-only">Sales during each event against a usual day</caption>
                <THead><tr><Th>Event</Th><Th>When</Th><Th numeric>Sales</Th><Th numeric className="hidden sm:table-cell">A usual day</Th><Th numeric>Against usual</Th>{write && <Th><span className="sr-only">Actions</span></Th>}</tr></THead>
                <TBody>
                  {past.slice().reverse().map((e) => {
                    const s = sales.get(e.id);
                    return (
                      <Tr key={e.id}>
                        <Td className="max-w-56"><span className="font-semibold">{e.name}</span>{e.location && <span className="block text-xs text-muted">near {e.location}</span>}{e.notes && <span className="block text-xs text-muted">{e.notes}</span>}</Td>
                        <Td className="whitespace-nowrap text-sm">{when(e)}</Td>
                        <Td numeric>{s ? formatMoney(s.sales_cents) : "—"}</Td>
                        <Td numeric className="hidden sm:table-cell">{s?.usual_cents ? formatMoney(s.usual_cents) : "—"}</Td>
                        <Td numeric className={cn("font-semibold", s?.vs_usual != null && (s.vs_usual >= 0.1 ? "text-success" : s.vs_usual <= -0.1 ? "text-danger" : ""))}>{pct(s?.vs_usual ?? null)}</Td>
                        {write && <Td><EventControls id={e.id} name={e.name} initial={values(e)} shops={shops} past /></Td>}
                      </Tr>
                    );
                  })}
                </TBody>
              </Table>
            </div>
          )}
          <p className="text-xs text-muted">Sales are income in your books on the event’s days, at its shop (or both). “A usual day” is the average for the same weekdays over the eight weeks before, counting only days with sales.</p>
        </section>
      </div>
      {write && <Card title="Add an event"><EventForm id={null} shops={shops} initial={{ name: "", startDate: today, endDate: "", locationId: "", kind: "event", notes: "", yearly: true }} /></Card>}
    </div>
  );
}

export default function EventsPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Events calendar" description="Fairs, parades, school days and big games: on Home the week before, and next to your sales afterwards." />
      <PageBody><Suspense fallback={<TableSkeleton />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
