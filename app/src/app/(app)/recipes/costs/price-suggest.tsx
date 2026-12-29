"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Field, Input, Select, Table, TBody, Td, Th, THead, Tr, cn, formatMoney, useToast } from "@/components/ui";
import { useStored } from "@/components/app/use-stored";
import type { CostSummary } from "@/lib/services/recipe-costs";
import { suggestPriceClient } from "@/lib/recipe-price";
import { setRecipePriceAction } from "../actions";

type Step = "5" | "25" | "50" | "100" | "99";

/** recipe cards under the target margin, and the price that would bring each back up */
export function PriceSuggest({ rows, canWrite }: { rows: CostSummary[]; canWrite: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [target, setTarget] = useStored("levelstone_recipe_target", "70");
  const [step, setStep] = useStored("levelstone_recipe_round", "25");
  const [busy, setBusy] = React.useState<string | null>(null);
  const t = Math.min(95, Math.max(0, Number(target) || 0)) / 100;
  const priced = rows.filter((r) => r.lines.length && r.cost_cents > 0);
  const under = priced.map((r) => {
    const margin = r.price_cents ? (r.price_cents - r.cost_cents) / r.price_cents : null;
    const suggest = Math.max(suggestPriceClient(r.cost_cents, t, step as Step), r.price_cents ?? 0);
    return { r, margin, suggest };
  }).filter((x) => x.margin == null || x.margin < t - 1e-9);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-3">
        <Field label="Keep at least this margin (%)" className="w-52"><Input type="number" inputMode="numeric" min={0} max={95} value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
        <Field label="Round prices up to" className="w-44">
          <Select value={step} onChange={(e) => setStep(e.target.value)}>
            <option value="5">5¢</option><option value="25">25¢</option><option value="50">50¢</option><option value="100">$1</option><option value="99">$x.49 or $x.99</option>
          </Select>
        </Field>
      </div>
      <p role="status" className="text-sm">
        {!priced.length ? "Add costs to a card to see a price for it."
          : under.length ? <><strong>{under.length} {under.length === 1 ? "card is" : "cards are"}</strong> under {Math.round(t * 100)}%, or {under.length === 1 ? "has" : "have"} no price yet.</>
          : `Every card with costs keeps at least ${Math.round(t * 100)}%.`}
      </p>
      {under.length > 0 && (
        <Table aria-label="Suggested prices">
          <THead><Tr><Th>Recipe</Th><Th className="text-right">Costs</Th><Th className="text-right">Sells for now</Th><Th className="text-right">Suggested</Th>{canWrite && <Th><span className="sr-only">Use</span></Th>}</Tr></THead>
          <TBody>
            {under.map(({ r, margin, suggest }) => (
              <Tr key={r.id}>
                <Td><Link href={`/recipes/${r.id}`} className="text-accent underline">{r.name}</Link>{r.size && <span className="text-muted"> · {r.size}</span>}</Td>
                <Td className="text-right tabular-nums">{formatMoney(Math.round(r.cost_cents))}</Td>
                <Td className={cn("text-right tabular-nums", margin != null && "text-danger")}>{r.price_cents == null ? <span className="text-muted">—</span> : `${formatMoney(r.price_cents)} (${Math.round(margin! * 100)}%)`}</Td>
                <Td className="text-right font-semibold tabular-nums">{formatMoney(suggest)} <span className="font-normal text-muted">({Math.round(((suggest - r.cost_cents) / suggest) * 100)}%)</span></Td>
                {canWrite && <Td className="text-right"><Button size="sm" variant="secondary" loading={busy === r.id} onClick={async () => {
                  setBusy(r.id);
                  const res = await setRecipePriceAction(r.id, suggest);
                  setBusy(null);
                  if (!res.ok) return toast({ tone: "danger", title: res.message });
                  toast({ tone: "success", title: `${r.name} now sells for ${formatMoney(suggest)} here. Change it in Square too.` });
                  router.refresh();
                }}>Use {formatMoney(suggest)}</Button></Td>}
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      <p className="text-xs text-muted">“Use” changes the price on the recipe card only. Change it in Square too, so the register charges it.</p>
    </div>
  );
}
