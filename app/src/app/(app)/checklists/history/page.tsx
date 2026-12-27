import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { listLocations } from "@/lib/services/locations";
import { checklistHistory } from "@/lib/services/checklists";
import { EmptyState, Table, TBody, Td, Th, THead, Tr, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { PrintButton } from "@/components/app/print-button";

export const metadata: Metadata = { title: "Past checklists" };
type SP = Promise<{ at?: string; days?: string }>;
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const locations = await listLocations(db, company.id);
  const at = locations.find((l) => l.id === sp.at)?.id ?? null;
  const days = sp.days === "90" ? 90 : sp.days === "7" ? 7 : 30;
  const rows = await checklistHistory(db, company.id, { from: shift(today, -(days - 1)), to: today, locationId: at });
  const tz = company.timezone || "UTC";
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const href = (p: { at?: string | null; days?: number }) => {
    const q = new URLSearchParams({ days: String(p.days ?? days) });
    const a = p.at === undefined ? at : p.at;
    if (a) q.set("at", a);
    return `/checklists/history?${q}`;
  };
  const pill = (label: string, target: string, current: boolean) => (
    <Link key={target} href={target} aria-current={current ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm print:hidden", current ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{label}</Link>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label="Period" className="flex flex-wrap gap-1">{[7, 30, 90].map((d) => pill(`Last ${d} days`, href({ days: d }), d === days))}</nav>
        {locations.length > 1 && <nav aria-label="Shop" className="flex flex-wrap gap-1">{pill("All shops", href({ at: null }), !at)}{locations.map((l) => pill(l.name, href({ at: l.id }), l.id === at))}</nav>}
        <span className="ml-auto flex flex-wrap items-center gap-3 print:hidden"><Link href="/checklists/report" className="text-sm text-accent underline">Inspection pack for a month</Link><PrintButton /></span>
      </div>
      {!rows.length ? <EmptyState title="Nothing done in this period" body="Checklists started from the Checklists page show up here." /> : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <caption className="sr-only">Checklists done, newest first</caption>
            <THead><tr><Th>Day</Th><Th>List</Th>{locations.length > 1 && <Th>Shop</Th>}<Th numeric>Done</Th><Th>Readings</Th><Th>Finished</Th></tr></THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.id}>
                  <Td className="whitespace-nowrap">{formatDate(r.run_date)}</Td>
                  <Td><Link href={`/checklists/runs/${r.id}`} className="font-semibold text-accent underline">{r.name}</Link></Td>
                  {locations.length > 1 && <Td>{r.location ?? "—"}</Td>}
                  <Td numeric>{r.done} of {r.total}</Td>
                  <Td>{r.flagged ? <span className="font-semibold text-danger">{r.flagged} off</span> : <span className="text-muted">All OK</span>}</Td>
                  <Td>{r.completed_at ? `${r.completed_by ?? "Someone"}, ${time(r.completed_at)}` : <span className="text-danger">Not finished</span>}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export default function HistoryPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Past checklists" description={<>Who did each list and when, with any reading that was off. <Link href="/checklists" className="underline print:hidden">Back to today</Link></>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={8} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
