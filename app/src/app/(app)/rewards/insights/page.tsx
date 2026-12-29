import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { rewardsProgram } from "@/lib/services/rewards";
import { LAPSED_DAYS, rewardsInsights } from "@/lib/services/rewards-insights";
import { Card, EmptyState, Table, formatDate } from "@/components/ui";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { MissYou } from "./miss-you";

export const metadata: Metadata = { title: "Rewards insights" };
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const change = (now: number, before: number) => before === 0 ? null : Math.round(((now - before) / before) * 100);

async function Body() {
  const { db, company, today } = await appContext();
  if (!can(company.role, "read") || company.role === "staff") return <NoAccess what="rewards insights" />;
  if (!(await rewardsProgram(db, company.id))) return <EmptyState title="Turn on the rewards club first" body="Once members are coming in, this shows who keeps coming back and who you haven’t seen in a while." />;
  const s = await rewardsInsights(db, company.id);
  const pct = change(s.visits_30, s.visits_prev_30);
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Came in, last 30 days", `${s.active_30}`, `of ${s.members} members`],
          ["Came back 2+ times", `${s.returning_30}`, s.active_30 ? `${Math.round((s.returning_30 / s.active_30) * 100)}% of those who came in` : ""],
          ["Visits, last 30 days", `${s.visits_30}`, pct == null ? "" : `${pct >= 0 ? "up" : "down"} ${Math.abs(pct)}% on the 30 days before`],
          ["New members", `${s.new_30}`, "in the last 30 days"],
        ].map(([label, value, sub]) => (
          <div key={label} className="rounded-lg border border-border p-3">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
            {sub && <dd className="text-xs text-muted">{sub}</dd>}
          </div>
        ))}
      </dl>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Your regulars" action={<span className="text-xs text-muted">last 90 days</span>}>
          {!s.top.length ? <p className="text-sm text-muted">No visits yet.</p> : (
            <Table>
              <thead><tr><th scope="col">Member</th><th scope="col" className="text-right">Visits</th><th scope="col">Last in</th></tr></thead>
              <tbody>{s.top.map((m) => (
                <tr key={m.id}><td><a href={`/rewards/${m.id}`} className="text-accent underline">{m.name}</a></td><td className="text-right tabular-nums">{m.visits}</td><td>{m.last_visit_at ? formatDate(m.last_visit_at.slice(0, 10)) : "—"}</td></tr>
              ))}</tbody>
            </Table>
          )}
        </Card>
        <Card title={`Not seen in ${LAPSED_DAYS}+ days (${s.lapsed.length})`}>
          {!s.lapsed.length ? <p className="text-sm text-muted">Everyone’s been in within {LAPSED_DAYS} days.</p>
            : can(company.role, "write") ? <MissYou members={s.lapsed} today={today} defaultUntil={shift(today, 14)} />
            : <p className="text-sm">{s.lapsed.map((m) => m.name).join(", ")}</p>}
        </Card>
      </div>
    </div>
  );
}

export default function RewardsInsightsPage() {
  return (
    <>
      <PageHeader title="Rewards insights" description="Who keeps coming back, and who you haven’t seen in a while." />
      <PageBody><Suspense fallback={<TableSkeleton />}><Body /></Suspense></PageBody>
    </>
  );
}
