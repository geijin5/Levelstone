"use client";
import * as React from "react";
import { Field, Input, Select, Table, TBody, Td, Th, THead, Tr, cn } from "@/components/ui";
import type { ItemProfit } from "@/lib/services/sales-insights";

const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const pct = (m: number) => `${Math.round(m * 100)}%`;

/** what each item would need to cost to keep a margin, now or after a supplier raises a price */
export function PriceCheck({ rows, stockNames }: { rows: ItemProfit[]; stockNames: string[] }) {
  const usable = rows.filter((r) => r.price_cents != null && r.cost_cents != null);
  const median = usable.length ? [...usable].map((r) => r.margin!).sort((a, b) => a - b)[Math.floor(usable.length / 2)] : 0.7;
  const [target, setTarget] = React.useState(String(Math.max(10, Math.min(90, Math.round(median * 20) * 5))));
  const [rise, setRise] = React.useState("0");
  const [which, setWhich] = React.useState("");
  const [step, setStep] = React.useState("25");
  const t = Math.min(95, Math.max(0, Number(target) || 0)) / 100;
  const up = Math.max(-90, Number(rise) || 0) / 100;
  const s = Number(step);

  const out = usable.map((r) => {
    const cost = r.uses.reduce((sum, u) => sum + u.per_sale * (u.unit_cost_cents ?? 0) * (!which || which === u.name ? 1 + up : 1), 0);
    const margin = r.price_cents! ? (r.price_cents! - cost) / r.price_cents! : 0;
    const need = t < 1 ? Math.ceil(cost / (1 - t) / s) * s : null;
    const suggest = need != null && margin < t - 1e-9 ? Math.max(need, r.price_cents!) : null;
    return { r, cost: Math.round(cost), margin, suggest };
  }).filter((x) => !which || x.r.uses.some((u) => u.name === which));
  const raise = out.filter((x) => x.suggest != null);

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Keep at least this margin (%)" help={`Your items’ middle margin now is ${pct(median)}`}>
          <Input type="number" inputMode="numeric" min={0} max={95} value={target} onChange={(e) => setTarget(e.target.value)} />
        </Field>
        <Field label="If this goes up">
          <Select value={which} onChange={(e) => setWhich(e.target.value)}>
            <option value="">All stock</option>
            {stockNames.map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </Field>
        <Field label="By (%)"><Input type="number" inputMode="decimal" value={rise} onChange={(e) => setRise(e.target.value)} /></Field>
        <Field label="Round prices up to">
          <Select value={step} onChange={(e) => setStep(e.target.value)}>
            <option value="5">5¢</option><option value="25">25¢</option><option value="50">50¢</option><option value="100">$1</option>
          </Select>
        </Field>
      </div>
      <p role="status" className="text-sm">
        {raise.length ? <><strong>{raise.length} {raise.length === 1 ? "item" : "items"}</strong> would be under {pct(t)}{up ? ` after a ${Math.round(up * 100)}% rise` : ""}. Change them in Square: Levelstone reads the new price on its next sync.</>
          : `Every item keeps at least ${pct(t)}${up ? ` after a ${Math.round(up * 100)}% rise` : ""}.`}
      </p>
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table aria-label="Price check">
          <THead><tr><Th>Square item</Th><Th numeric>Price now</Th><Th numeric>Stock it uses</Th><Th numeric>Margin</Th><Th numeric>Price to charge</Th></tr></THead>
          <TBody>
            {out.map(({ r, cost, margin, suggest }) => (
              <Tr key={`${r.connection_id}:${r.object_id}`}>
                <Td><span className="font-semibold">{r.name}</span>{r.option_name && <span className="text-muted"> · {r.option_name}</span>}</Td>
                <Td numeric>{money(r.price_cents!)}</Td>
                <Td numeric>{money(cost)}{cost !== r.cost_cents && <span className="block text-xs text-muted">was {money(r.cost_cents!)}</span>}</Td>
                <Td numeric className={cn(margin < t && "text-danger font-semibold")}>{pct(margin)}</Td>
                <Td numeric>{suggest != null ? <span className="font-semibold">{money(suggest)} <span className="font-normal text-muted">(+{money(suggest - r.price_cents!)})</span></span> : <span className="text-muted">Keep</span>}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
      {rows.length > usable.length && <p className="text-sm text-muted">{rows.length - usable.length} more Square items aren’t here: they have no set price, or aren’t linked to stock with costs yet.</p>}
    </div>
  );
}
