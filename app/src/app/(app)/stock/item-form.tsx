"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ScanLine } from "lucide-react";
import { BarcodeScanner } from "@/components/app/barcode-scanner";
import { Banner, Button, Dialog, DialogContent, Field, Input, Select } from "@/components/ui";
import { createItemAction, updateItemAction } from "./actions";

export type ItemValues = { name: string; unit: string; madeHere: boolean; reorderAt: string; shelfDays: string; buyFrom: string; orderUpTo: string; unitCost: string };

/** a new stock item, or changes to one */
export function ItemForm({ id, initial, code, locations, places = [] }: { id?: string; initial?: ItemValues; code?: string; locations: { id: string; name: string }[]; places?: string[] }) {
  const router = useRouter();
  const [v, setV] = React.useState<ItemValues>(initial ?? { name: "", unit: "each", madeHere: !code, reorderAt: "", shelfDays: "", buyFrom: "", orderUpTo: "", unitCost: "" });
  const [barcode, setBarcode] = React.useState(code ?? "");
  const [start, setStart] = React.useState({ qty: "", location: locations[0]?.id ?? "" });
  const [scan, setScan] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const fe = (f: string) => (error?.field === f ? error.message : undefined);
  const set = (p: Partial<ItemValues>) => setV((x) => ({ ...x, ...p }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const input = { ...v, ...(id ? {} : { barcode: v.madeHere ? "" : barcode, startQty: start.qty, locationId: start.location || null }) };
    const r = id ? await updateItemAction(id, input) : await createItemAction(input);
    setBusy(false);
    if (!r.ok) return setError({ message: r.message, field: r.field });
    router.push(`/stock/${id ?? (r.data as string)}${id ? "" : "?saved=1"}`);
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
      {error && !fe("name") && !fe("code") && <Banner tone="danger" title="Not saved">{error.message}</Banner>}
      <Field label="Name" required error={fe("name")}><Input value={v.name} onChange={(e) => set({ name: e.target.value })} maxLength={100} placeholder="Vanilla ice cream, Red Bull 8.4 oz…" /></Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-xs text-muted">Its barcode</legend>
        <label className="flex items-start gap-2 text-sm"><input type="radio" name="kind" checked={v.madeHere} onChange={() => set({ madeHere: true })} className="mt-1" />
          <span><strong>I print labels for it</strong><span className="block text-muted">Ice cream, loaded tea: Levelstone makes the barcode for your Nelko labels.</span></span></label>
        <label className="flex items-start gap-2 text-sm"><input type="radio" name="kind" checked={!v.madeHere} onChange={() => set({ madeHere: false })} className="mt-1" />
          <span><strong>It comes with a barcode</strong><span className="block text-muted">Cone boxes, Red Bull, syrups: scan the one on the package.</span></span></label>
      </fieldset>
      {!v.madeHere && !id && (
        <Field label="Barcode on the package" error={fe("code")} help="Scan it, or type the numbers under the bars. You can add a case's barcode later.">
          <div className="flex gap-2">
            <Input value={barcode} onChange={(e) => setBarcode(e.target.value)} className="num" autoComplete="off" />
            <Button type="button" variant="secondary" onClick={() => setScan(true)}><ScanLine aria-hidden className="size-4" />Scan</Button>
          </div>
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Counted in" help="tub, can, box, bottle, jug"><Input value={v.unit} onChange={(e) => set({ unit: e.target.value })} maxLength={30} /></Field>
        <Field label="Running low at (optional)" error={fe("reorderAt")}><Input inputMode="decimal" value={v.reorderAt} onChange={(e) => set({ reorderAt: e.target.value })} className="num" /></Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Buy enough to have (optional)" error={fe("orderUpTo")} help="The shopping list asks for enough to get back to this">
          <Input inputMode="decimal" value={v.orderUpTo} onChange={(e) => set({ orderUpTo: e.target.value })} className="num" />
        </Field>
        <Field label="Where you buy it (optional)" help="Sam’s Club, Costco, a supplier: groups the shopping list">
          <Input value={v.buyFrom} onChange={(e) => set({ buyFrom: e.target.value })} maxLength={60} list="buy-from-places" />
        </Field>
      </div>
      <Field label={`Cost per ${v.unit.trim() || "unit"} (optional)`} error={fe("unitCost")} help={v.madeHere ? "What it costs you to make one, for profit per item" : "What one costs you, for profit per item"}>
        <Input inputMode="decimal" value={v.unitCost} onChange={(e) => set({ unitCost: e.target.value })} className="num max-w-40" placeholder="$0.00" />
      </Field>
      {v.madeHere && (
        <Field label="Keeps for, in days (optional)" error={fe("shelfDays")} help="Printed on the label as a use-by date">
          <Input inputMode="numeric" value={v.shelfDays} onChange={(e) => set({ shelfDays: e.target.value })} className="num max-w-40" />
        </Field>
      )}
      {!id && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="On hand now (optional)" error={fe("startQty")}><Input inputMode="decimal" value={start.qty} onChange={(e) => setStart({ ...start, qty: e.target.value })} className="num" /></Field>
          {locations.length > 0 && (
            <Field label="At"><Select value={start.location} onChange={(e) => setStart({ ...start, location: e.target.value })}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
          )}
        </div>
      )}
      <datalist id="buy-from-places">{places.map((p) => <option key={p} value={p} />)}</datalist>
      <div className="flex gap-2"><Button type="submit" loading={busy}>{id ? "Save" : "Add item"}</Button><Button type="button" variant="secondary" onClick={() => router.back()}>Cancel</Button></div>
      <Dialog open={scan} onOpenChange={setScan}>
        <DialogContent title="Scan the package’s barcode">
          {scan && <BarcodeScanner onCode={(c) => { setBarcode(c); setScan(false); }} />}
        </DialogContent>
      </Dialog>
    </form>
  );
}
