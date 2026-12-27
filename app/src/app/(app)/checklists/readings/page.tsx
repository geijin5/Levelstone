import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle, TrendingUp } from "lucide-react";
import { appContext } from "@/lib/context";
import { listLocations } from "@/lib/services/locations";
import { readingSeries } from "@/lib/services/checklists";
import { Card, EmptyState, cn } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ReadingChart } from "@/components/app/reading-chart";
import { drift } from "@/lib/checklists/drift";

export const metadata: Metadata = { title: "Temperatures" };
type SP = Promise<{ at?: string; days?: string }>;
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const locations = await listLocations(db, company.id);
  const at = locations.find((l) => l.id === sp.at)?.id ?? null;
  const days = sp.days === "90" ? 90 : sp.days === "7" ? 7 : 30;
  const from = shift(today, -(days - 1));
  const series = await readingSeries(db, company.id, { from, to: today, locationId: at });
  const href = (p: { at?: string | null; days?: number }) => {
    const q = new URLSearchParams({ days: String(p.days ?? days) });
    const a = p.at === undefined ? at : p.at;
    if (a) q.set("at", a);
    return `/checklists/readings?${q}`;
  };
  const pill = (label: string, target: string, current: boolean) => (
    <Link key={target} href={target} aria-current={current ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm", current ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{label}</Link>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label="Period" className="flex flex-wrap gap-1">{[7, 30, 90].map((d) => pill(`Last ${d} days`, href({ days: d }), d === days))}</nav>
        {locations.length > 1 && <nav aria-label="Shop" className="flex flex-wrap gap-1">{pill("All shops", href({ at: null }), !at)}{locations.map((l) => pill(l.name, href({ at: l.id }), l.id === at))}</nav>}
      </div>
      {!series.length ? <EmptyState title="No readings in this period" body="Temperatures typed on a checklist show here, one chart for each thing measured at each shop." /> : (
        <div className="grid gap-4 xl:grid-cols-2">
          {series.map((s) => {
            const off = s.readings.filter((r) => r.out).length;
            const last = s.readings.at(-1)!;
            const d = drift(s, today);
            const warming = d != null && d >= 3;
            return (
              <Card key={s.key} title={`${s.text}${s.location && locations.length > 1 ? ` · ${s.location}` : ""}`}>
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    <span>Latest <strong>{last.value}{s.unit ?? ""}</strong></span>
                    {(s.min != null || s.max != null) && <span className="text-muted">OK {s.min ?? "any"} to {s.max ?? "any"}{s.unit ?? ""}</span>}
                    {off > 0 && <span className="flex items-center gap-1 font-semibold text-danger"><AlertTriangle aria-hidden className="size-4" />{off} {off === 1 ? "reading" : "readings"} off</span>}
                    {warming && <span className="flex items-center gap-1 font-semibold text-warning"><TrendingUp aria-hidden className="size-4" />{d}° warmer this week than the weeks before</span>}
                  </div>
                  <ReadingChart series={s} tz={company.timezone || "UTC"} from={from} to={today} />
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function ReadingsPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Temperatures" description={<>Freezer and fridge readings from the checklists over time, so a slowly failing one shows up early. <Link href="/checklists" className="underline">Back to checklists</Link></>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
