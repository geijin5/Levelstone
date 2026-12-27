import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle, Check, Minus } from "lucide-react";
import { appContext } from "@/lib/context";
import { listLocations } from "@/lib/services/locations";
import { readingSeries, runsInPeriod } from "@/lib/services/checklists";
import { EmptyState, Select, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { PrintButton } from "@/components/app/print-button";
import { ReadingChart } from "@/components/app/reading-chart";

export const metadata: Metadata = { title: "Inspection pack" };
type SP = Promise<{ at?: string; month?: string }>;

const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const lastDay = (m: string) => { const d = new Date(`${m}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const locations = await listLocations(db, company.id);
  const at = locations.find((l) => l.id === sp.at)?.id ?? locations[0]?.id ?? null;
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : today.slice(0, 7);
  const from = `${month}-01`, to = lastDay(month) < today ? lastDay(month) : today;
  const [runs, series] = await Promise.all([runsInPeriod(db, company.id, { from, to, locationId: at }), readingSeries(db, company.id, { from, to, locationId: at })]);
  const tz = company.timezone || "UTC";
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const shop = locations.find((l) => l.id === at)?.name;
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(`${today.slice(0, 7)}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - i); return d.toISOString().slice(0, 7); });
  const days = [...new Set(runs.map((r) => r.run.run_date))];
  const flagged = runs.reduce((n, r) => n + r.checks.filter((c) => c.out_of_range).length, 0);
  const unfinished = runs.filter((r) => !r.run.completed_at).length;

  return (
    <div className="flex flex-col gap-6">
      <form className="flex flex-wrap items-end gap-2 print:hidden" action="/checklists/report">
        <label className="flex flex-col gap-1 text-xs text-muted">Month
          <Select name="month" defaultValue={month} className="w-44">{months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</Select>
        </label>
        {locations.length > 1 && (
          <label className="flex flex-col gap-1 text-xs text-muted">Shop
            <Select name="at" defaultValue={at ?? ""} className="w-44">{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>
          </label>
        )}
        <button type="submit" className="h-9 rounded-md border border-border px-3 text-sm">Show</button>
        <span className="ml-auto"><PrintButton /></span>
      </form>

      <header className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold">{company.name}{shop ? ` · ${shop}` : ""}</h2>
        <p className="text-sm">Checklists and temperature records, {monthName(month)}{to < lastDay(month) ? ` (to ${formatDate(to)})` : ""}</p>
        <p className="text-sm text-muted">{runs.length} {runs.length === 1 ? "checklist" : "checklists"} on {days.length} {days.length === 1 ? "day" : "days"} · {flagged} {flagged === 1 ? "reading" : "readings"} outside range{unfinished ? ` · ${unfinished} not finished` : ""}</p>
      </header>

      {!runs.length ? <EmptyState title="No checklists this month" body="Checklists done at this shop show here, ready to print." /> : (
        <>
          {series.length > 0 && (
            <section aria-labelledby="h-temps" className="flex flex-col gap-3">
              <h2 id="h-temps" className="text-base font-semibold">Temperatures</h2>
              <div className="grid gap-4 md:grid-cols-2 print:grid-cols-2">
                {series.map((s) => (
                  <div key={s.key} className="break-inside-avoid rounded-lg border border-border p-3">
                    <h3 className="text-sm font-semibold">{s.text}{(s.min != null || s.max != null) && <span className="font-normal text-muted"> · OK {s.min ?? "any"} to {s.max ?? "any"}{s.unit ?? ""}</span>}</h3>
                    <ReadingChart series={s} tz={tz} from={from} to={to} />
                  </div>
                ))}
              </div>
            </section>
          )}
          <section aria-labelledby="h-days" className="flex flex-col gap-4">
            <h2 id="h-days" className="text-base font-semibold">Day by day</h2>
            {runs.map((r) => (
              <article key={r.run.id} className="break-inside-avoid rounded-lg border border-border p-3">
                <h3 className="text-sm font-semibold">{formatDate(r.run.run_date)} · {r.run.name}
                  <span className="font-normal text-muted"> · {r.run.completed_at ? `finished by ${r.run.completed_by ?? "someone"} at ${time(r.run.completed_at)}` : "not finished"}</span>
                </h3>
                <table className="mt-2 w-full text-left text-sm">
                  <caption className="sr-only">{r.run.name} on {formatDate(r.run.run_date)}</caption>
                  <thead><tr className="text-xs text-muted"><th className="py-1 font-normal">Job</th><th className="py-1 font-normal">Result</th><th className="py-1 font-normal">By</th><th className="py-1 text-right font-normal">Time</th></tr></thead>
                  <tbody>
                    {r.items.map((i) => {
                      const c = r.checks.find((x) => x.item_id === i.id);
                      return (
                        <tr key={i.id} className="border-t border-border align-top">
                          <td className="py-1 pr-2">{i.text}</td>
                          <td className={cn("py-1 pr-2", c?.out_of_range && "font-semibold text-danger")}>
                            <span className="flex items-center gap-1">
                              {!c ? <><Minus aria-hidden className="size-3.5 text-muted" />Not done</> : c.out_of_range ? <AlertTriangle aria-hidden className="size-3.5" /> : <Check aria-hidden className="size-3.5 text-success" />}
                              {c && (i.kind === "number" ? `${c.value}${i.unit ?? ""}${c.out_of_range ? " (outside range)" : ""}` : "Done")}
                            </span>
                            {c?.note && <span className="block font-normal text-fg">Note: {c.note}</span>}
                          </td>
                          <td className="py-1 pr-2 text-muted">{c?.done_by_email ?? ""}</td>
                          <td className="py-1 text-right text-muted">{c ? time(c.done_at) : ""}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </article>
            ))}
          </section>
        </>
      )}
      <p className="text-xs text-muted">Printed from Levelstone. Each entry was recorded on the phone at the time shown, by the person named.</p>
    </div>
  );
}

export default function ReportPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Inspection pack" description={<span className="print:hidden">A month of checklists and temperatures, to print or save as a PDF for a health inspector. <Link href="/checklists" className="underline">Back to checklists</Link></span>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={8} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
