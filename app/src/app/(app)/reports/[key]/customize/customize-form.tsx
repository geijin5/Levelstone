"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Amount, Banner, Button, Card, Checkbox, Field, Input, buttonStyles, cn, useToast } from "@/components/ui";
import { MILEAGE_KEY, type PlLayout } from "@/lib/reports/pl-layout";
import { milesText, ratesText, type MileageSummary } from "@/lib/services/mileage";
import { resetPlLayoutAction, savePlLayoutAction } from "../../actions";

export type CustomizeAccount = { id: string; parentId: string | null; label: string; depth: number; active: boolean };

export function PlCustomizeForm({ layout, sections, mileage }: { layout: PlLayout; sections: { label: string; accounts: CustomizeAccount[] }[]; mileage: MileageSummary }) {
  const router = useRouter();
  const toast = useToast();
  const [title, setTitle] = React.useState(layout.title ?? "");
  const [showZero, setShowZero] = React.useState(layout.showZero);
  const [withMileage, setWithMileage] = React.useState(layout.mileage);
  const [byRate, setByRate] = React.useState(layout.mileageByRate);
  const [hidden, setHidden] = React.useState(() => new Set(layout.hidden));
  const [pinned, setPinned] = React.useState(() => new Set(layout.pinned));
  const [labels, setLabels] = React.useState<Record<string, string>>(layout.labels);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();

  const parent = React.useMemo(() => new Map(sections.flatMap((s) => s.accounts.map((a) => [a.id, a.parentId] as const))), [sections]);
  /** left out because an account above it is */
  const underHidden = (id: string) => {
    for (let x = parent.get(id) ?? null, n = 0; x && n < 50; x = parent.get(x) ?? null, n++) if (hidden.has(x)) return true;
    return false;
  };
  const toggle = (id: string, show: boolean) => setHidden((h) => { const n = new Set(h); if (show) n.delete(id); else n.add(id); return n; });
  const pin = (id: string, on: boolean) => setPinned((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; });
  const setLabel = (id: string, v: string) => setLabels((l) => ({ ...l, [id]: v }));
  const count = hidden.size;

  function finish(r: { ok: boolean; message?: string }, done: string) {
    if (!r.ok) { setError(r.message ?? "That didn’t save."); return; }
    toast({ tone: "success", title: done });
    router.push("/reports/profit-and-loss");
    router.refresh();
  }
  const save = () => {
    setError(null);
    const clean = Object.fromEntries(Object.entries(labels).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
    start(async () => finish(await savePlLayoutAction({ title: title.trim() || null, hidden: [...hidden], pinned: [...pinned].filter((id) => !hidden.has(id)), labels: clean, showZero, mileage: withMileage, mileageByRate: withMileage && byRate }), "Profit and loss layout saved"));
  };
  const reset = () => {
    setError(null);
    start(async () => finish(await resetPlLayoutAction(), "Back to the standard profit and loss"));
  };

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      {error && <Banner tone="danger" title="That didn’t save">{error}</Banner>}

      <Card title="The report">
        <div className="flex flex-col gap-4 text-sm">
          <Field label="Title" help="Leave it empty for “Profit and loss”.">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Profit and loss" />
          </Field>
          <Checkbox checked={showZero} onCheckedChange={(v) => setShowZero(v === true)} label="Show every account, even with nothing in the period (as $0.00)" />
        </div>
      </Card>

      <Card title="Mileage">
        <div className="flex flex-col gap-4 text-sm">
          <Checkbox checked={withMileage} onCheckedChange={(v) => setWithMileage(v === true)} label="Add a mileage line under Expenses: business miles from the mileage log × your rate" />
          {withMileage && (
            <>
              <Field label="Name for the mileage line">
                <Input value={labels[MILEAGE_KEY] ?? ""} onChange={(e) => setLabel(MILEAGE_KEY, e.target.value)} maxLength={80} placeholder="Mileage" />
              </Field>
              <Checkbox checked={byRate} onCheckedChange={(v) => setByRate(v === true)}
                label="Show the miles and rate on the line, one line for each rate when the rate changed during the period (for your tax preparer)" />
            </>
          )}
          <p className="text-muted">
            This fiscal year so far: {milesText(mileage.miles)} of business trips at {ratesText(mileage)} = <Amount cents={mileage.cents} />.{" "}
            <Link href="/expenses/mileage" className="text-accent underline underline-offset-2">Open the mileage log</Link> to add trips or change the rate.
          </p>
          <p className="text-xs text-muted">The mileage line is worked out from the log, not posted to your books, so it changes this report’s totals but not the balance sheet.</p>
        </div>
      </Card>

      <section aria-labelledby="rows" className="flex flex-col gap-3">
        <div>
          <h2 id="rows" className="text-sm font-semibold">Accounts</h2>
          <p className="text-sm text-muted">
            Untick an account to leave it out of the report and its totals (its sub-accounts go with it; the report notes what was left out).
            Tick “Always show” to keep an account on the report even when it has nothing in the period.
            Type a name to show it differently on the report; your chart of accounts doesn’t change.
          </p>
        </div>
        {sections.map((s) => (
          <fieldset key={s.label} className="rounded-lg border border-border bg-bg">
            <legend className="sr-only">{s.label}</legend>
            <p aria-hidden className="border-b border-border bg-surface px-4 py-2 text-sm font-semibold">{s.label}</p>
            <ul className="divide-y divide-border">
              {s.accounts.map((a) => {
                const inherited = underHidden(a.id);
                const shown = !hidden.has(a.id) && !inherited;
                return (
                  <li key={a.id} className={cn("flex flex-wrap items-center gap-3 px-4 py-2", !shown && "bg-surface")} style={{ paddingLeft: `calc(${a.depth} * 1.25rem + 1rem)` }}>
                    <Checkbox checked={shown} disabled={inherited} onCheckedChange={(v) => toggle(a.id, v === true)} label={`Show ${a.label}`} hideLabel />
                    <span className={cn("min-w-48 flex-1 wrap-anywhere", !shown && "text-muted line-through")}>
                      {a.label}{!a.active && <span className="text-xs text-muted"> (inactive)</span>}
                      {inherited && <span className="text-xs text-muted no-underline"> left out with the account above</span>}
                    </span>
                    <Checkbox checked={shown && (showZero || pinned.has(a.id))} disabled={!shown || showZero} onCheckedChange={(v) => pin(a.id, v === true)} label="Always show" aria-label={`Always show ${a.label}`} />
                    <Input aria-label={`Name on the report for ${a.label}`} className="w-64" value={labels[a.id] ?? ""} onChange={(e) => setLabel(a.id, e.target.value)} maxLength={80} placeholder="Same name" disabled={!shown} />
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))}
      </section>

      <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border bg-bg py-3">
        <Button onClick={save} loading={pending}>Save layout</Button>
        <Link href="/reports/profit-and-loss" className={buttonStyles({ variant: "secondary" })}>Cancel</Link>
        <Button variant="ghost" onClick={reset} disabled={pending}>Back to standard</Button>
        <span className="text-xs text-muted">{count ? `${count} account${count === 1 ? "" : "s"} left out` : "Every account shows"}</span>
      </div>
    </div>
  );
}
