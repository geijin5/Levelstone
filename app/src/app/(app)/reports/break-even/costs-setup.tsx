"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Input, MoneyInput, Select, formatMoney, useToast } from "@/components/ui";
import type { MoneyPlan } from "@/lib/services/money-plans";
import { removeFixedCostAction, saveFixedCostAction, savePlanSettingsAction, saveSeasonAction } from "./actions";

const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const monthsText = (l: number[]) => (l.length === 12 ? "every month" : l.map((m) => M[m - 1]).join(", "));

function MonthPicks({ value, onChange, label }: { value: number[]; onChange: (v: number[]) => void; label: string }) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="text-xs text-muted">{label}</legend>
      <div className="flex flex-wrap gap-1">
        {ALL.map((m) => {
          const on = value.includes(m);
          return <button key={m} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== m) : [...value, m].sort((a, b) => a - b))}
            className={`min-h-9 min-w-11 rounded-md border px-2 text-sm ${on ? "border-accent bg-accent-subtle font-medium" : "border-border text-muted"}`}>{M[m - 1]}</button>;
        })}
      </div>
    </fieldset>
  );
}

/** the owner's numbers behind break-even and the off-season planner */
export function CostsSetup({ plan }: { plan: MoneyPlan }) {
  const router = useRouter();
  const toast = useToast();
  const [c, setC] = React.useState<{ name: string; monthly: number | null; locationId: string; months: number[] }>({ name: "", monthly: null, locationId: "", months: ALL });
  const [err, setErr] = React.useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [pct, setPct] = React.useState(plan.variable_pct != null ? String(plan.variable_pct) : "");
  const [aside, setAside] = React.useState<number | null>(plan.set_aside_cents || null);
  const [behind, setBehind] = React.useState<number | null>(plan.alert_behind_cents);
  const done = async (k: string, p: Promise<{ ok: boolean; message?: string; field?: string }>, title: string) => {
    setBusy(k);
    const r = await p;
    setBusy(null);
    if (!r.ok) { setErr({ message: r.message ?? "Not saved", field: r.field }); return false; }
    setErr(null);
    toast({ tone: "success", title });
    router.refresh();
    return true;
  };
  const e = (f: string) => (err?.field === f ? err.message : undefined);
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="fc" className="flex flex-col gap-3">
        <h3 id="fc" className="font-semibold">Fixed costs</h3>
        <p className="text-sm text-muted">What you pay each month whether you sell or not: rent, wages, insurance, loan payments, phone and internet. A shared cost is split between the shops open that month.</p>
        {plan.costs.length > 0 && (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border" aria-label="Fixed costs">
            {plan.costs.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="flex flex-col"><span className="font-medium">{x.name}: {formatMoney(x.monthly_cents)} a month</span><span className="text-xs text-muted">{x.location ?? "Shared"} · {monthsText(x.months)}</span></span>
                <Button size="sm" variant="ghost" aria-label={`Remove ${x.name}`} onClick={() => done("rm", removeFixedCostAction(x.id), "Removed")}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
        <form aria-label="Add a fixed cost" className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-3" onSubmit={async (ev) => {
          ev.preventDefault();
          if (await done("add", saveFixedCostAction(null, { ...c, monthly: c.monthly == null ? "" : c.monthly / 100 }), `Added ${c.name}`)) setC({ name: "", monthly: null, locationId: c.locationId, months: ALL });
        }}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="What" error={e("name")}><Input value={c.name} maxLength={60} onChange={(ev) => setC({ ...c, name: ev.target.value })} placeholder="Rent" required /></Field>
            <Field label="A month" error={e("monthly")}><MoneyInput value={c.monthly} onValueChange={(v) => setC({ ...c, monthly: v })} required /></Field>
            <Field label="For" error={e("locationId")}><Select value={c.locationId} onChange={(ev) => setC({ ...c, locationId: ev.target.value })}><option value="">Shared</option>{plan.shops.map((s) => <option key={s.location_id} value={s.location_id}>{s.name}</option>)}</Select></Field>
          </div>
          <MonthPicks label="Paid in (wages for summer help only in summer, say)" value={c.months} onChange={(months) => setC({ ...c, months })} />
          {e("months") && <p className="text-sm text-danger">{e("months")}</p>}
          <Button type="submit" variant="secondary" size="sm" className="self-start" loading={busy === "add"}>Add the cost</Button>
        </form>
      </section>

      {plan.shops.length > 0 && (
        <section aria-labelledby="ss" className="flex flex-col gap-3">
          <h3 id="ss" className="font-semibold">When each shop is open</h3>
          {plan.shops.map((s) => <SeasonRow key={s.location_id} s={s} onSave={(open, days) => done(`s-${s.location_id}`, saveSeasonAction(s.location_id, { openMonths: open, daysAWeek: days }), `Saved ${s.name}`)} busy={busy === `s-${s.location_id}`} />)}
        </section>
      )}

      <form aria-label="Costs that rise with sales" className="flex flex-col gap-3" onSubmit={(ev) => { ev.preventDefault(); void done("pct", savePlanSettingsAction({ variablePct: pct, setAside: (aside ?? 0) / 100, alertBehind: behind == null ? null : behind / 100 }), "Saved"); }}>
        <h3 className="font-semibold">Costs that rise with sales, savings and alerts</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Share of each sale spent on stock, cups and card fees (%)" error={e("variablePct")}
            help={plan.suggested_pct != null ? `Your books say about ${plan.suggested_pct}% over the last year. Leave it empty to use that.` : "Leave it empty if you’re not sure: it’s counted as 0%."}>
            <Input type="number" inputMode="decimal" min={0} max={95} step="0.1" value={pct} onChange={(ev) => setPct(ev.target.value)} placeholder={plan.suggested_pct != null ? String(plan.suggested_pct) : "30"} />
          </Field>
          <Field label="Cash already set aside for the off-season" help="For the off-season planner"><MoneyInput value={aside} onValueChange={setAside} /></Field>
          <Field label="Alert me when a shop is this far behind for the month (optional)" error={e("alertBehind")}
            help="Checked each morning, at most once a week per shop. Choose how you hear in Stock → Alerts."><MoneyInput value={behind} onValueChange={setBehind} placeholder="500.00" /></Field>
        </div>
        <Button type="submit" variant="secondary" size="sm" className="self-start" loading={busy === "pct"}>Save</Button>
      </form>
    </div>
  );
}

function SeasonRow({ s, onSave, busy }: { s: MoneyPlan["shops"][number]; onSave: (open: number[], days: number) => void; busy: boolean }) {
  const [open, setOpen] = React.useState(s.open_months);
  const [days, setDays] = React.useState(String(s.days_a_week));
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <span className="text-sm font-medium">{s.name}</span>
      <MonthPicks label="Open in" value={open} onChange={setOpen} />
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Days a week"><Select value={days} onChange={(e) => setDays(e.target.value)} className="w-24">{[1, 2, 3, 4, 5, 6, 7].map((d) => <option key={d} value={d}>{d}</option>)}</Select></Field>
        <Button size="sm" variant="secondary" loading={busy} onClick={() => onSave(open, Number(days))}>Save {s.name}</Button>
      </div>
    </div>
  );
}
