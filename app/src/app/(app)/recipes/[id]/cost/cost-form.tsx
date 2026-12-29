"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Banner, Button, Field, IconButton, Input, Select, formatMoney } from "@/components/ui";
import { saveRecipeCostAction } from "../../actions";

type Stock = { id: string; name: string; unit: string; unit_cost_cents: number | null };
export type CostDraftLine = { stockItemId: string; name: string; qty: string; unit: string; unitCost: string };
const blank: CostDraftLine = { stockItemId: "", name: "", qty: "1", unit: "", unitCost: "" };

/** the same reading of "1/40" the server uses, for the running total */
const qtyOf = (s: string) => {
  const f = s.trim().match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  const n = f ? Number(f[1]) / Number(f[2]) : Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function CostForm({ id, stock, initial, price: initialPrice }: { id: string; stock: Stock[]; initial: CostDraftLine[]; price: string }) {
  const router = useRouter();
  const [lines, setLines] = React.useState<CostDraftLine[]>(initial.length ? initial : [blank]);
  const [price, setPrice] = React.useState(initialPrice);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const set = (i: number, p: Partial<CostDraftLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const byId = new Map(stock.map((s) => [s.id, s]));
  const costs = lines.map((l) => {
    const q = qtyOf(l.qty);
    const each = l.stockItemId ? byId.get(l.stockItemId)?.unit_cost_cents ?? null : l.unitCost.trim() ? Number(l.unitCost.replace(/[$,]/g, "")) * 100 : null;
    return q != null && each != null && Number.isFinite(each) ? q * each : null;
  });
  const total = costs.reduce<number>((s, c) => s + (c ?? 0), 0);
  const missing = costs.some((c) => c == null);
  const p = price.trim() ? Math.round(Number(price.replace(/[$,]/g, "")) * 100) : null;
  return (
    <form className="flex max-w-3xl flex-col gap-5" onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const r = await saveRecipeCostAction(id, { price, lines: lines.filter((l) => l.stockItemId || l.name.trim()).map((l) => ({ ...l, stockItemId: l.stockItemId || null })) });
        if (!r.ok) return setError(r.message);
        router.push(`/recipes/${id}`);
      });
    }}>
      {error && <Banner tone="danger" title={error} />}
      <ol className="flex flex-col gap-3" aria-label="What it costs to make">
        {lines.map((l, i) => {
          const s = l.stockItemId ? byId.get(l.stockItemId) : null;
          return (
            <li key={i} className="flex flex-col gap-3 rounded-lg border border-border p-3">
              <div className="flex items-end gap-2">
                <Field label={`Line ${i + 1}`} className="flex-1">
                  <Select value={l.stockItemId || "own"} onChange={(e) => set(i, { stockItemId: e.target.value === "own" ? "" : e.target.value })}>
                    <option value="own">Something else (cups, lids, straws…)</option>
                    <optgroup label="From Stock">{stock.map((x) => <option key={x.id} value={x.id}>{x.name}{x.unit_cost_cents == null ? " (no cost yet)" : ""}</option>)}</optgroup>
                  </Select>
                </Field>
                <IconButton label={`Remove line ${i + 1}`} variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : [blank]))} />
              </div>
              {s ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={`How many ${s.unit}`} help={`A fraction works: 1/40 if a ${s.unit} makes 40`}><Input value={l.qty} inputMode="decimal" onChange={(e) => set(i, { qty: e.target.value })} required /></Field>
                  <p className="self-center text-sm text-muted">{s.unit_cost_cents == null ? <>No cost in Stock yet: add it in <strong>Stock → Profit per item</strong>.</> : <>{formatMoney(Math.round(s.unit_cost_cents))} a {s.unit}{costs[i] != null && <> · <strong className="text-fg">{formatMoney(Math.round(costs[i]!))}</strong> here</>}</>}</p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-4">
                  <Field label="What" className="sm:col-span-2"><Input value={l.name} maxLength={100} onChange={(e) => set(i, { name: e.target.value })} placeholder="24 oz cup and lid" /></Field>
                  <Field label="How many"><Input value={l.qty} inputMode="decimal" onChange={(e) => set(i, { qty: e.target.value })} /></Field>
                  <Field label="Cost each"><Input value={l.unitCost} inputMode="decimal" onChange={(e) => set(i, { unitCost: e.target.value })} placeholder="0.12" /></Field>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <Button variant="secondary" className="self-start" onClick={() => setLines((ls) => [...ls, blank])}><Plus aria-hidden className="size-4" />Add a line</Button>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="It sells for" help="Your Square price for this size"><Input value={price} inputMode="decimal" onChange={(e) => setPrice(e.target.value)} placeholder="5.50" /></Field>
        <div className="self-center text-sm" role="status">
          Costs <strong>{formatMoney(Math.round(total))}</strong> to make{missing && " so far (some lines have no cost)"}
          {p != null && p > 0 && !missing && <>, leaving <strong>{formatMoney(p - Math.round(total))}</strong> ({Math.round(((p - total) / p) * 100)}%)</>}
        </div>
      </div>
      <Button type="submit" className="self-start" loading={pending}>Save the costs</Button>
    </form>
  );
}
