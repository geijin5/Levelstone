"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button, Field, Input, Select, useToast } from "@/components/ui";
import type { PlanRow } from "@/lib/services/flavor-plans";
import { addPlanAction, copyLastYearAction, removePlanAction } from "./actions";

/** one month of the plan: its flavors, and a way to add one */
export function MonthCard({ month, label, rows, shops, canEdit, hasLastYear }: {
  month: string; label: string; rows: PlanRow[]; shops: { id: string; name: string }[]; canEdit: boolean; hasLastYear: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = React.useState("");
  const [shop, setShop] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const id = `m-${month}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      <h2 id={id} className="font-semibold">{label}</h2>
      {rows.length ? (
        <ul className="flex flex-col gap-1.5" aria-label={`Flavors in ${label}`}>
          {rows.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-2 text-sm">
              <span className="flex flex-col">
                <span>{r.name}{r.location && <span className="text-muted"> · {r.location}</span>}</span>
                {r.on_hand != null && <span className="text-xs text-muted">{r.on_hand} {r.unit} on hand{r.buy_from ? ` · from ${r.buy_from}` : ""}</span>}
              </span>
              {canEdit && <button type="button" aria-label={`Remove ${r.name} from ${label}`} className="rounded p-1 text-muted hover:bg-surface-sunken" onClick={async () => {
                const res = await removePlanAction(r.id);
                if (!res.ok) return toast({ tone: "danger", title: res.message });
                router.refresh();
              }}><X aria-hidden className="size-4" /></button>}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">Nothing planned.</p>}
      {canEdit && (
        <form aria-label={`Add a flavor to ${label}`} className="flex flex-col gap-2" onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true); setErr(null);
          const res = await addPlanAction({ month, name, locationId: shop || null });
          setBusy(false);
          if (!res.ok) return setErr(res.message);
          setName("");
          router.refresh();
        }}>
          <Field label="Flavor" hideLabel error={err ?? undefined}><Input value={name} list="plan-flavors" maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Add a flavor" /></Field>
          {shops.length > 1 && <Field label="Shop" hideLabel><Select value={shop} onChange={(e) => setShop(e.target.value)}><option value="">Every shop</option>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" variant="secondary" loading={busy} disabled={!name.trim()}>Add</Button>
            {hasLastYear && !rows.length && <Button type="button" size="sm" variant="ghost" onClick={async () => {
              const res = await copyLastYearAction(month);
              if (!res.ok) return toast({ tone: "danger", title: res.message });
              toast({ tone: "success", title: `Copied ${res.data} from last year` });
              router.refresh();
            }}>Copy last year’s</Button>}
          </div>
        </form>
      )}
    </section>
  );
}
