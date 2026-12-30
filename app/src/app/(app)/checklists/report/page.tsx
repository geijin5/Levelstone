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
import { AllergenTable } from "@/components/app/allergen-table";
import { listRecipes } from "@/lib/services/recipes";

export const metadata: Metadata = { title: "Inspection pack" };
type SP = Promise<{ at?: string; month?: string; allergens?: string | string[] }>;

const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const lastDay = (m: string) => { const d = new Date(`${m}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const locations = await listLocations(db, company.id);
  const at = locations.find((l) => l.id === sp.at)?.id ?? locations[0]?.id ?? null;
  const last90 = sp.month === "90";
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : today.slice(0, 7);
  const from = last90 ? addDays(today, -89) : `${month}-01`, to = last90 ? today : lastDay(month) < today ? lastDay(month) : today;
  // the form sends allergens=0 always, and allergens=1 too when ticked; no value at all means the default (shown)
  const al = [sp.allergens ?? []].flat();
  const withAllergens = !al.length || al.includes("1");
  const [runs, series, recipes] = await Promise.all([runsInPeriod(db, company.id, { from, to, locationId: at }), readingSeries(db, company.id, { from, to, locationId: at }), withAllergens ? listRecipes(db, company.id) : Promise.resolve([])]);
  const period = last90 ? `the last 90 days (${formatDate(from)} to ${formatDate(to)})` : `${monthName(month)}${to < lastDay(month) ? ` (to ${formatDate(to)})` : ""}`;
  const tz = company.timezone || "UTC";
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const shop = locations.find((l) => l.id === at)?.name;
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(`${today.slice(0, 7)}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - i); return d.toISOString().slice(0, 7); });
  const days = [...new Set(runs.map((r) => r.run.run_date))];
  const flagged = runs.reduce((n, r) => n + r.checks.filter((c) => c.out_of_range).length, 0);
  const unfinished = runs.filter((r) => !r.run.completed_at).length;
  // days in the period with no daily checklist done at this shop
  const done = new Set(runs.filter((r) => r.run.schedule === "daily").map((r) => r.run.run_date));
  const missed: string[] = [];
  // counted from the first daily checklist in the period, so the days before the shop started using them don't show
  const first = [...done].sort()[0];
  if (first) for (let d = first; d <= to; d = addDays(d, 1)) if (!done.has(d)) missed.push(d);

  return (
    <div className="flex flex-col gap-6">
      <form className="flex flex-wrap items-end gap-2 print:hidden" action="/checklists/report">
        <label className="flex flex-col gap-1 text-xs text-muted">Period
          <Select name="month" defaultValue={last90 ? "90" : month} className="w-44"><option value="90">Last 90 days</option>{months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</Select>
        </label>
        {locations.length > 1 && (
          <label className="flex flex-col gap-1 text-xs text-muted">Shop
            <Select name="at" defaultValue={at ?? ""} className="w-44">{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>
          </label>
        )}
        <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" name="allergens" value="1" defaultChecked={withAllergens} className="size-4" />Allergen chart</label>
        <input type="hidden" name="allergens" value="0" />
        <button type="submit" className="h-9 rounded-md border border-border px-3 text-sm">Show</button>
        <span className="ml-auto"><PrintButton /></span>
      </form>

      <header className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold">{company.name}{shop ? ` · ${shop}` : ""}</h2>
        <p className="text-sm">Checklists and temperature records, {period}</p>
        <p className="text-sm text-muted">{runs.length} {runs.length === 1 ? "checklist" : "checklists"} on {days.length} {days.length === 1 ? "day" : "days"} · {flagged} {flagged === 1 ? "reading" : "readings"} outside range{unfinished ? ` · ${unfinished} not finished` : ""}{missed.length ? ` · ${missed.length} ${missed.length === 1 ? "day" : "days"} with no checklist` : ""}</p>
      </header>

      {!runs.length ? <EmptyState title={last90 ? "No checklists in the last 90 days" : "No checklists this month"} body="Checklists done at this shop show here, ready to print." /> : (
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
          {missed.length > 0 && (
            <section aria-labelledby="h-missed" className="flex flex-col gap-2">
              <h2 id="h-missed" className="text-base font-semibold">Days with no checklist</h2>
              <p className="text-sm">{missed.map((d) => formatDate(d)).join(", ")}</p>
              <p className="text-xs text-muted">Days the shop was closed show here too.</p>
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
      {withAllergens && recipes.length > 0 && (
        <section aria-labelledby="h-allergens" className="flex break-before-page flex-col gap-2">
          <h2 id="h-allergens" className="text-base font-semibold">Allergens</h2>
          <p className="text-xs text-muted">● contains · ◐ may contain (shared scoops, toppings or machines), from the recipe cards as of {formatDate(today)}.</p>
          <AllergenTable rows={recipes} />
        </section>
      )}
      <p className="text-xs text-muted">Printed from Levelstone. Each entry was recorded on the phone at the time shown, by the person named.</p>
    </div>
  );
}

export default function ReportPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Inspection pack" description={<span className="print:hidden">Checklists, temperatures and the allergen chart, to print or save as a PDF for a health inspector. <Link href="/checklists" className="underline">Back to checklists</Link></span>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={8} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
