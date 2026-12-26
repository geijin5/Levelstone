"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Printer, Share2 } from "lucide-react";
import { Banner, Button, Checkbox, Field, Input, Select, useToast } from "@/components/ui";
import type { ShoppingRow } from "@/lib/services/stock";
import { shoppingText } from "@/lib/stock/shopping";
import { receiveAction } from "../actions";

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

/** the list to take on a supply run: how many of each, ticked off as it goes in the cart, then added to stock */
export function ShoppingList({ rows, locations, at, canWrite, title }: { rows: ShoppingRow[]; locations: { id: string; name: string }[]; at: string | null; canWrite: boolean; title: string }) {
  const router = useRouter();
  const toast = useToast();
  const [qty, setQty] = React.useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.id, r.suggest ? String(r.suggest) : ""])));
  const [got, setGot] = React.useState<Set<string>>(new Set());
  const [into, setInto] = React.useState(at ?? locations[0]?.id ?? "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const groups = React.useMemo(() => {
    const m = new Map<string, ShoppingRow[]>();
    for (const r of rows) m.set(r.buy_from ?? "", [...(m.get(r.buy_from ?? "") ?? []), r]);
    return [...m];
  }, [rows]);
  const text = () => shoppingText(rows.map((r) => ({ name: r.name, unit: r.unit, buy_from: r.buy_from, qty: qty[r.id] ?? "" })), title);

  async function share() {
    const t = text();
    if (navigator.share) {
      try { await navigator.share({ title, text: t }); return; } catch (e) { if ((e as Error).name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(t); toast({ tone: "success", title: "List copied. Paste it into a text or a note." }); }
    catch { toast({ tone: "danger", title: "Couldn’t copy the list here" }); }
  }

  async function receive() {
    const lines = rows.filter((r) => got.has(r.id)).map((r) => ({ itemId: r.id, qty: qty[r.id] ?? "" }));
    if (!lines.length) return setError("Tick what you bought first");
    if (lines.some((l) => !(Number(l.qty) > 0))) return setError("Enter how many you bought of each ticked item");
    setBusy(true);
    const r = await receiveAction({ locationId: into || null, lines });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setError(null);
    setGot(new Set());
    toast({ tone: "success", title: `Added ${r.data} ${r.data === 1 ? "item" : "items"} to stock${locations.length ? ` at ${locations.find((l) => l.id === into)?.name}` : ""}` });
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2 print:hidden">
        <Button variant="secondary" onClick={() => void share()}><Share2 aria-hidden className="size-4" />Share list</Button>
        <Button variant="secondary" onClick={() => window.print()}><Printer aria-hidden className="size-4" />Print</Button>
      </div>
      {groups.map(([place, items]) => (
        <section key={place} aria-labelledby={`g-${place}`} className="flex flex-col gap-2">
          <h2 id={`g-${place}`} className="text-sm font-semibold">{place || "Anywhere"}</h2>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {items.map((r) => (
              <li key={r.id} className="flex items-center gap-3 p-3">
                <Checkbox aria-label={`Got ${r.name}`} checked={got.has(r.id)} onCheckedChange={(v) => setGot((s) => { const n = new Set(s); if (v === true) n.add(r.id); else n.delete(r.id); return n; })} />
                <div className="min-w-0 flex-1">
                  <p className={got.has(r.id) ? "truncate font-semibold text-muted line-through" : "truncate font-semibold"}>{r.name}</p>
                  <p className="text-xs text-muted">{fmt(r.on_hand)} {r.unit} on hand{r.reorder_at != null ? ` · low at ${fmt(r.reorder_at)}` : ""}{r.order_up_to != null ? ` · have ${fmt(r.order_up_to)}` : ""}</p>
                </div>
                <Input aria-label={`How many ${r.name} to buy`} inputMode="decimal" value={qty[r.id] ?? ""} onChange={(e) => setQty({ ...qty, [r.id]: e.target.value })} className="num w-20 text-right" placeholder="#" />
                <span className="w-14 truncate text-xs text-muted">{r.unit}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {canWrite && (
        <div className="flex flex-col gap-3 rounded-lg border border-border p-4 print:hidden">
          <p className="text-sm">Back from the store? Tick what you got and add it to stock in one go.</p>
          {error && <Banner tone="danger" title={error} />}
          <div className="flex flex-wrap items-end gap-3">
            {locations.length > 0 && (
              <Field label="Put it at" className="min-w-40">
                <Select value={into} onChange={(e) => setInto(e.target.value)}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>
              </Field>
            )}
            <Button loading={busy} onClick={() => void receive()}>Add {got.size || ""} ticked to stock</Button>
          </div>
        </div>
      )}
    </div>
  );
}
