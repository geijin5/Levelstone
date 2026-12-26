"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ScanLine, Trash2 } from "lucide-react";
import { BarcodeScanner } from "@/components/app/barcode-scanner";
import { Banner, Button, Dialog, DialogContent, Field, Input, Select, useToast } from "@/components/ui";
import { addBarcodeAction, makeCodeAction, moveAction, removeBarcodeAction, setActiveAction, transferAction } from "../actions";

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

export function Barcodes({ itemId, madeHere, codes, canWrite }: { itemId: string; madeHere: boolean; codes: { id: string; code: string; per_scan: number; label: string | null }[]; canWrite: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [adding, setAdding] = React.useState(false);
  const [scan, setScan] = React.useState(false);
  const [f, setF] = React.useState({ code: "", perScan: "1", label: "" });
  const [error, setError] = React.useState<string | null>(null);
  const after = (r: { ok: boolean; message?: string }, ok: string) => {
    if (!r.ok) return toast({ tone: "danger", title: r.message ?? "That didn’t work" });
    toast({ tone: "success", title: ok });
    router.refresh();
  };
  return (
    <div className="flex flex-col gap-3 text-sm">
      {codes.length === 0 ? <p className="text-muted">No barcode yet.</p> : (
        <ul className="flex flex-col gap-1">
          {codes.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2">
              <span><span className="num font-semibold">{c.code}</span> <span className="text-muted">· one scan = {fmt(c.per_scan)}{c.label ? ` (${c.label})` : ""}</span></span>
              {canWrite && <Button size="sm" variant="ghost" aria-label={`Remove barcode ${c.code}`} onClick={async () => after(await removeBarcodeAction(itemId, c.id), "Barcode removed")}><Trash2 aria-hidden className="size-4" /></Button>}
            </li>
          ))}
        </ul>
      )}
      {canWrite && !adding && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>Add a barcode</Button>
          {madeHere && codes.length === 0 && <Button size="sm" variant="secondary" onClick={async () => { const r = await makeCodeAction(itemId); after(r, r.ok ? `Made ${r.data}` : ""); }}>Make a label barcode</Button>}
        </div>
      )}
      {adding && (
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          const r = await addBarcodeAction(itemId, f);
          if (!r.ok) return setError(r.message);
          setAdding(false); setF({ code: "", perScan: "1", label: "" }); setError(null);
          after(r, "Barcode added");
        }}>
          {error && <Banner tone="danger" title={error} />}
          <Field label="Barcode">
            <div className="flex gap-2">
              <Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} className="num" autoComplete="off" />
              <Button type="button" variant="secondary" onClick={() => setScan(true)}><ScanLine aria-hidden className="size-4" />Scan</Button>
            </div>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="One scan counts as" help="24 for a case of 24"><Input inputMode="decimal" value={f.perScan} onChange={(e) => setF({ ...f, perScan: e.target.value })} className="num" /></Field>
            <Field label="Called (optional)"><Input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="Case of 24" maxLength={40} /></Field>
          </div>
          <div className="flex gap-2"><Button type="submit" size="sm">Add</Button><Button type="button" size="sm" variant="secondary" onClick={() => setAdding(false)}>Cancel</Button></div>
          <Dialog open={scan} onOpenChange={setScan}>
            <DialogContent title="Scan the barcode">{scan && <BarcodeScanner onCode={(c) => { setF((x) => ({ ...x, code: c })); setScan(false); }} />}</DialogContent>
          </Dialog>
        </form>
      )}
    </div>
  );
}

const KINDS = [
  { key: "count", label: "Count: set how many there are" },
  { key: "received", label: "Add: more came in, or was made" },
  { key: "used", label: "Take out: opened or used" },
  { key: "waste", label: "Throw out: spoiled or broken" },
  { key: "moved", label: "Move: took some to another shop" },
] as const;

export function AdjustStock({ itemId, unit, locations }: { itemId: string; unit: string; locations: { id: string; name: string }[] }) {
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = React.useState<{ kind: (typeof KINDS)[number]["key"]; qty: string; location: string; to: string; note: string }>({ kind: "count", qty: "", location: locations[0]?.id ?? "", to: locations[1]?.id ?? "", note: "" });
  const kinds = KINDS.filter((k) => k.key !== "moved" || locations.length > 1);
  const moving = f.kind === "moved";
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  return (
    <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" onSubmit={async (e) => {
      e.preventDefault();
      if (f.qty.trim() === "") return setError("Enter how many");
      setBusy(true);
      if (moving) {
        const t = await transferAction({ itemId, fromId: f.location, toId: f.to, qty: f.qty, note: f.note });
        setBusy(false);
        if (!t.ok) return setError(t.message);
        const name = (id: string) => locations.find((l) => l.id === id)?.name;
        toast({ tone: "success", title: `Moved. ${name(f.location)} has ${fmt(t.data!.onHandFrom)}, ${name(f.to)} has ${fmt(t.data!.onHandTo)}` });
        setError(null);
        setF({ ...f, qty: "", note: "" });
        return router.refresh();
      }
      const r = await moveAction({ itemId, kind: f.kind as Exclude<typeof f.kind, "moved">, qty: f.qty, locationId: f.location || null, note: f.note });
      setBusy(false);
      if (!r.ok) return setError(r.message);
      setError(null);
      setF({ ...f, qty: "", note: "" });
      toast({ tone: "success", title: r.data!.id ? `Saved. ${fmt(r.data!.onHand)} ${unit} on hand there now` : "That’s what was there already" });
      router.refresh();
    }}>
      {error && <div className="sm:col-span-2 lg:col-span-4"><Banner tone="danger" title={error} /></div>}
      <Field label="What happened"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind })}>{kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</Select></Field>
      <Field label={`How many${unit === "each" ? "" : ` ${unit}`}${f.kind === "count" ? " there are" : ""}`}><Input inputMode="decimal" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} className="num" /></Field>
      {locations.length > 0 && <Field label={moving ? "From" : "At"}><Select value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>}
      {moving && <Field label="To"><Select value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>}
      <Field label="Note (optional)"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={300} /></Field>
      <Button type="submit" loading={busy} className="sm:col-span-2 lg:col-span-1 lg:justify-self-start">Save</Button>
    </form>
  );
}

export function ItemActive({ id, name, active }: { id: string; name: string; active: boolean }) {
  const router = useRouter();
  const toast = useToast();
  return (
    <Button variant="ghost" onClick={async () => {
      const r = await setActiveAction(id, !active);
      if (!r.ok) return toast({ tone: "danger", title: r.message });
      toast({ tone: "success", title: active ? `${name} is inactive` : `${name} is active again` });
      router.refresh();
    }}>{active ? "Make inactive" : "Make active"}</Button>
  );
}
