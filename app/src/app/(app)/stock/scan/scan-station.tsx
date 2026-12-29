"use client";
import * as React from "react";
import Link from "next/link";
import { Minus, Plus, Undo2 } from "lucide-react";
import { BarcodeScanner } from "@/components/app/barcode-scanner";
import { useStored } from "@/components/app/use-stored";
import { Banner, Button, Checkbox, Combobox, Field, Input, Select, buttonStyles, cn, type ComboOption } from "@/components/ui";
import type { Scanned } from "@/lib/services/stock";
import { addBarcodeAction, lookupAction, moveAction, transferAction, undoAction } from "../actions";

type Mode = "received" | "used" | "count" | "moved";
const MODES: { key: Mode; label: string; verb: string }[] = [
  { key: "received", label: "Add stock", verb: "Added" },
  { key: "used", label: "Take out", verb: "Took out" },
  { key: "count", label: "Count", verb: "Counted" },
  { key: "moved", label: "Move", verb: "Moved" },
];
type Done = { key: number; moveId: string | null; itemId: string; text: string; undone?: boolean };
const LOC_KEY = "levelstone_stock_location";
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

/**
 * The scanning screen, made for a phone: point the camera at a barcode (or use a Bluetooth or USB
 * scanner, which types the code), and it's added, taken out or counted at the shop picked.
 */
export function ScanStation({ locations, items, canEdit = true }: { locations: { id: string; name: string }[]; items: ComboOption[]; canEdit?: boolean }) {
  const [mode, setMode] = React.useState<Mode>("received");
  const [quick, setQuick] = React.useState(true);
  const [found, setFound] = React.useState<(Scanned & { qty: string }) | null>(null);
  const [unknown, setUnknown] = React.useState<string | null>(null);
  const [typed, setTyped] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<Done[]>([]);
  const [attach, setAttach] = React.useState<{ item: string | null; perScan: string; label: string }>({ item: null, perScan: "1", label: "" });
  const seq = React.useRef(0);

  const [stored, setLocation] = useStored(LOC_KEY, "");
  const location = locations.some((l) => l.id === stored) ? stored : locations[0]?.id ?? "";
  const loc = location || null;
  const locName = locations.find((l) => l.id === location)?.name;
  const [toPick, setTo] = React.useState("");
  const others = locations.filter((l) => l.id !== location);
  const to = others.some((l) => l.id === toPick) ? toPick : others[0]?.id ?? "";
  const toName = locations.find((l) => l.id === to)?.name;
  const modes = MODES.filter((m) => m.key !== "moved" || locations.length > 1);

  async function save(s: Scanned, qty: number) {
    if (mode === "moved") {
      setBusy(true);
      const t = await transferAction({ itemId: s.itemId, fromId: location, toId: to, qty, source: "scan" });
      setBusy(false);
      if (!t.ok) return setError(t.message);
      const text = `Moved ${fmt(qty)} ${s.unit} of ${s.name} from ${locName} to ${toName}. ${locName} has ${fmt(t.data!.onHandFrom)}, ${toName} has ${fmt(t.data!.onHandTo)}`;
      setDone((d) => [{ key: ++seq.current, moveId: t.data!.id, itemId: s.itemId, text }, ...d].slice(0, 25));
      return setFound(null);
    }
    setBusy(true);
    const r = await moveAction({ itemId: s.itemId, kind: mode, qty, locationId: loc, source: "scan" });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    const verb = MODES.find((m) => m.key === mode)!.verb;
    const text = mode === "count"
      ? `${s.name}: counted ${fmt(qty)} ${s.unit}`
      : `${verb} ${fmt(qty)} ${s.unit} of ${s.name}. ${fmt(r.data!.onHand)} on hand${locName ? ` at ${locName}` : ""}`;
    setDone((d) => [{ key: ++seq.current, moveId: r.data!.id, itemId: s.itemId, text }, ...d].slice(0, 25));
    setFound(null);
  }

  async function onCode(code: string) {
    if (busy) return;
    setError(null);
    setUnknown(null);
    const r = await lookupAction(code, loc);
    if (!r.ok) return setError(r.message);
    if (!r.data) { setFound(null); setUnknown(code); return; }
    if (!r.data.active) return setError(`${r.data.name} is marked inactive. Open it in Stock to use it again.`);
    if (quick && mode !== "count") return save(r.data, r.data.perScan);
    setFound({ ...r.data, qty: mode === "count" ? String(r.data.onHand) : String(r.data.perScan) });
  }

  async function undo(d: Done) {
    if (!d.moveId) return;
    const r = await undoAction(d.moveId, d.itemId);
    if (!r.ok) return setError(r.message);
    setDone((all) => all.map((x) => (x.key === d.key ? { ...x, undone: true } : x)));
  }

  async function attachCode() {
    if (!unknown || !attach.item) return;
    const r = await addBarcodeAction(attach.item, { code: unknown, perScan: attach.perScan, label: attach.label });
    if (!r.ok) return setError(r.message);
    const code = unknown;
    setUnknown(null);
    setAttach({ item: null, perScan: "1", label: "" });
    await onCode(code);
  }

  const step = (by: number) => found && setFound({ ...found, qty: String(Math.max(0, Math.round((Number(found.qty || 0) + by) * 1000) / 1000)) });

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <div role="radiogroup" aria-label="What scanning does" className={cn("grid gap-1 rounded-lg bg-surface p-1", modes.length === 4 ? "grid-cols-4" : "grid-cols-3")}>
        {modes.map((m) => (
          <button key={m.key} type="button" role="radio" aria-checked={mode === m.key} onClick={() => { setMode(m.key); setFound(null); }}
            className={cn("h-11 rounded-md text-sm font-semibold", mode === m.key ? "bg-bg text-accent shadow-card" : "text-muted")}>{m.label}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-4">
        {locations.length > 0 && (
          <Field label={mode === "moved" ? "From" : "At"} className="min-w-40 flex-1">
            <Select value={location} onChange={(e) => setLocation(e.target.value)}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
        )}
        {mode === "moved" && (
          <Field label="To" className="min-w-40 flex-1">
            <Select value={to} onChange={(e) => setTo(e.target.value)}>
              {others.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
        )}
        {mode !== "count" && <Checkbox label="Save each scan straight away" checked={quick} onCheckedChange={(v) => setQuick(v === true)} className="mb-3" />}
      </div>

      <BarcodeScanner onCode={onCode} paused={!!found || !!unknown || busy} />

      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { void onCode(typed.trim()); setTyped(""); } }}>
        <Field label="Or type the code (a Bluetooth scanner types it here)" className="flex-1">
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" enterKeyHint="go" className="num" />
        </Field>
        <Button type="submit" variant="secondary" className="self-end">Find</Button>
      </form>

      <div aria-live="polite" className="flex flex-col gap-4">
        {error && <Banner tone="danger" title={error} />}
        {found && (
          <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
            <div>
              <p className="text-base font-semibold">{found.name}</p>
              <p className="text-sm text-muted">{fmt(found.onHand)} {found.unit} on hand{locName ? ` at ${locName}` : ""}{found.label ? ` · ${found.label}` : ""}</p>
            </div>
            <Field label={`How many${found.unit === "each" ? "" : ` ${found.unit}`}${mode === "count" ? " are there" : ""}?`}>
              <div className="flex items-center gap-2">
                <Button type="button" variant="secondary" aria-label="One less" onClick={() => step(-1)}><Minus aria-hidden className="size-4" /></Button>
                <Input inputMode="decimal" value={found.qty} onChange={(e) => setFound({ ...found, qty: e.target.value })} className="num text-center text-lg" data-autofocus />
                <Button type="button" variant="secondary" aria-label="One more" onClick={() => step(1)}><Plus aria-hidden className="size-4" /></Button>
              </div>
            </Field>
            <div className="flex gap-2">
              <Button className="h-12 flex-1 text-base" loading={busy} onClick={() => { const q = Number(found.qty); if (!Number.isFinite(q) || q < 0 || (mode !== "count" && q === 0)) return setError("Enter how many"); void save(found, q); }}>
                {mode === "count" ? "Save count" : mode === "received" ? "Add" : mode === "moved" ? `Move to ${toName}` : "Take out"}
              </Button>
              <Button variant="secondary" className="h-12" onClick={() => setFound(null)}>Cancel</Button>
            </div>
          </div>
        )}
        {unknown && (
          <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
            <p className="text-base font-semibold">That barcode isn’t on anything yet</p>
            <p className="num text-sm text-muted">{unknown}</p>
            {!canEdit && <p className="text-sm">Ask the owner to add it in Stock. For now, find the item on the Stock list and change its count there.</p>}
            {canEdit && <Link href={`/stock/new?code=${encodeURIComponent(unknown)}`} className={buttonStyles()}>New item with this barcode</Link>}
            {canEdit && items.length > 0 && (
              <>
                <p className="text-sm text-muted">Or add it to an item you have, like a case of something already on the list:</p>
                <Field label="Item"><Combobox label="Item" options={items} value={attach.item} onChange={(v) => setAttach({ ...attach, item: v })} placeholder="Choose an item" /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="One scan counts as"><Input inputMode="decimal" value={attach.perScan} onChange={(e) => setAttach({ ...attach, perScan: e.target.value })} className="num" /></Field>
                  <Field label="Called (optional)"><Input value={attach.label} onChange={(e) => setAttach({ ...attach, label: e.target.value })} placeholder="Case of 24" maxLength={40} /></Field>
                </div>
                <Button variant="secondary" disabled={!attach.item} onClick={() => void attachCode()}>Add the barcode to it</Button>
              </>
            )}
            <Button variant="ghost" onClick={() => setUnknown(null)}>Scan something else</Button>
          </div>
        )}
      </div>

      {done.length > 0 && (
        <section aria-labelledby="done-h" className="flex flex-col gap-2">
          <h2 id="done-h" className="text-sm font-semibold">This visit</h2>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {done.map((d) => (
              <li key={d.key} className="flex items-center justify-between gap-3 p-3 text-sm">
                <span className={d.undone ? "text-muted line-through" : ""}>{d.text}</span>
                {d.moveId && !d.undone && <Button size="sm" variant="ghost" onClick={() => void undo(d)}><Undo2 aria-hidden className="size-4" />Undo</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <Link href="/stock" className={buttonStyles({ variant: "ghost" })}>Back to stock</Link>
    </div>
  );
}
