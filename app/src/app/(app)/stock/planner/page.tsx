import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listLocations } from "@/lib/services/locations";
import { addMonths, monthStart, orderBy, planSuggestions, plans } from "@/lib/services/flavor-plans";
import { Banner, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { MonthCard } from "./month-card";

export const metadata: Metadata = { title: "Flavor planner" };
const monthLabel = (first: string) => new Date(`${first}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

async function Body() {
  const { db, company, today } = await appContext();
  const canEdit = can(company.role, "write");
  const start = monthStart(today), end = addMonths(start, 11);
  const [rows, past, suggestions, locations] = await Promise.all([
    plans(db, company.id, start, end), plans(db, company.id, addMonths(start, -12), addMonths(start, -1)), planSuggestions(db, company.id), listLocations(db, company.id),
  ]);
  const shops = locations.filter((l) => l.is_active).map((l) => ({ id: l.id, name: l.name }));
  const months = Array.from({ length: 12 }, (_, i) => addMonths(start, i));
  const pastMonths = new Set(past.map((p) => p.month.slice(5, 7)));
  // what to order soon: flavors in months whose order-by date is within three weeks
  const in3weeks = new Date(Date.parse(`${today}T12:00:00Z`) + 21 * 864e5).toISOString().slice(0, 10);
  const soon = months.filter((m) => m > start && orderBy(m) <= in3weeks)
    .map((m) => ({ m, rows: rows.filter((r) => r.month === m) })).filter((x) => x.rows.length);
  return (
    <div className="flex flex-col gap-6">
      {soon.map(({ m, rows: rs }) => (
        <Banner key={m} tone="info" title={`Order for ${monthLabel(m)} by ${formatDate(orderBy(m))}`}>
          {rs.map((r) => `${r.name}${r.location ? ` (${r.location})` : ""}${r.on_hand != null ? `: ${r.on_hand} ${r.unit} on hand${r.buy_from ? `, from ${r.buy_from}` : ""}` : ""}`).join(" · ")}
        </Banner>
      ))}
      <datalist id="plan-flavors">{suggestions.map((s) => <option key={s.name} value={s.name}>{s.votes ? `${s.votes} votes` : undefined}</option>)}</datalist>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {months.map((m) => <MonthCard key={m} month={m} label={monthLabel(m)} rows={rows.filter((r) => r.month === m)} shops={shops} canEdit={canEdit} hasLastYear={pastMonths.has(m.slice(5, 7))} />)}
      </div>
      <p className="text-sm text-muted">Suggestions come from the flavors you make in Stock and what customers voted for. A flavor with the same name as a Stock item shows what’s on hand.</p>
    </div>
  );
}

export default function PlannerPage() {
  return (
    <>
      <PageHeader title="Flavor planner" description="Which flavors run each month, and when to order for them." />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense></PageBody>
    </>
  );
}
