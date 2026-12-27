"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, ScanLine } from "lucide-react";
import { Button, Input, useToast, cn } from "@/components/ui";
import { BarcodeScanner } from "@/components/app/barcode-scanner";
import type { SheetLine, Summary } from "@/lib/services/stock-count";
import { lookupAction } from "../../actions";
import { countLineAction, finishCountAction } from "../actions";
import { CountSummary } from "./summary";

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

export function Counter({ countId, locationId, lines: initial, summary }: { countId: string; locationId: string | null; lines: SheetLine[]; summary: Summary }) {
  const router = useRouter();
  const toast = useToast();
  const [lines, setLines] = React.useState(initial);
  const firstOpen = Math.max(0, initial.findIndex((l) => !l.done));
  const startAt = initial.every((l) => l.done) ? initial.length : firstOpen;
  const valueFor = (l?: SheetLine) => (l?.done && l.counted != null ? String(l.counted) : "");
  const [i, setI] = React.useState(startAt);
  const [value, setValue] = React.useState(valueFor(initial[startAt]));
  const [busy, setBusy] = React.useState(false);
  const [scan, setScan] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const done = lines.filter((l) => l.done).length;
  const line = lines[i];
  const atEnd = i >= lines.length;

  React.useEffect(() => { input.current?.focus(); }, [i]);
  const go = (k: number, list = lines) => { setI(k); setValue(valueFor(list[k])); };

  // the summary comes from the server: fetch it fresh on reaching the end
  React.useEffect(() => { if (atEnd) router.refresh(); }, [atEnd, router]);

  const next = (from: number, list = lines) => { const n = list.findIndex((l, k) => k > from && !l.done); return n < 0 ? list.length : n; };

  async function save(skip = false) {
    if (!line) return;
    setBusy(true);
    const r = await countLineAction({ countId, itemId: line.item_id, counted: skip ? null : value });
    setBusy(false);
    if (!r.ok) return toast({ tone: "danger", title: r.message });
    const updated = lines.map((l, k) => (k === i ? { ...l, done: true, counted: r.data!.counted, expected: r.data!.expected } : l));
    setLines(updated);
    if (!skip) {
      const d = r.data!.diff;
      toast({ tone: d < 0 ? "danger" : "success", title: d === 0 ? `${line.name}: matches` : `${line.name}: ${fmt(Math.abs(d))} ${line.unit} ${d < 0 ? "fewer" : "more"} than Stock expected (${fmt(r.data!.expected)})` });
    }
    go(next(i, updated), updated);
  }

  async function onCode(code: string) {
    const r = await lookupAction(code, locationId);
    if (!r.ok || !r.data) return toast({ tone: "danger", title: `No item has the barcode ${code}` });
    const k = lines.findIndex((l) => l.item_id === r.data!.itemId);
    if (k >= 0) { go(k); setScan(false); }
  }

  if (!lines.length) return <p className="text-sm text-muted">There’s nothing in Stock to count yet. Add your items on the Stock page first.</p>;

  if (atEnd) {
    return (
      <div className="flex flex-col gap-4">
        <CountSummary summary={summary} />
        <div className="flex flex-wrap gap-2">
          <Button loading={busy} onClick={async () => {
            setBusy(true);
            const r = await finishCountAction(countId);
            setBusy(false);
            if (!r.ok) return toast({ tone: "danger", title: r.message });
            toast({ tone: "success", title: "Count finished" });
            router.refresh();
          }}>Finish the count</Button>
          {lines.length > 0 && <Button variant="ghost" onClick={() => go(0)}>Go back over it</Button>}
        </div>
      </div>
    );
  }

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <div className="flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" aria-label="Items counted" aria-valuemin={0} aria-valuemax={lines.length} aria-valuenow={done}>
          <div className="h-full bg-success" style={{ width: `${(done / Math.max(1, lines.length)) * 100}%` }} />
        </div>
        <span className="text-sm text-muted">{done} of {lines.length}</span>
      </div>
      <form className="flex flex-col gap-3 rounded-lg border border-border p-4" onSubmit={(e) => { e.preventDefault(); if (value.trim()) void save(); }}>
        <span className="text-xs text-muted">Item {i + 1} of {lines.length}</span>
        <label htmlFor="counted" className="text-xl font-semibold">{line.name}</label>
        <div className="flex items-center gap-2">
          <Input ref={input} id="counted" inputMode="decimal" className="h-12 w-32 text-lg" value={value} onChange={(e) => setValue(e.target.value)} aria-describedby="counted-unit" />
          <span id="counted-unit" className="text-muted">{line.unit}</span>
        </div>
        {line.done && line.expected != null && line.counted != null && (
          <p className={cn("text-sm", line.counted < line.expected ? "text-danger" : "text-muted")}>Counted {fmt(line.counted)}; Stock expected {fmt(line.expected)}.{line.counted_by ? ` By ${line.counted_by}.` : ""}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy} disabled={!value.trim()}>{line.done ? "Update" : "Save and next"}</Button>
          <Button type="button" variant="ghost" onClick={() => void save(true)}>Skip</Button>
        </div>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" disabled={i === 0} onClick={() => go(i - 1)}><ChevronLeft aria-hidden className="size-4" />Back</Button>
        <Button variant="secondary" size="sm" onClick={() => setScan(!scan)}><ScanLine aria-hidden className="size-4" />{scan ? "Stop scanning" : "Scan to find an item"}</Button>
        <Button variant="ghost" size="sm" onClick={() => go(next(i))}>{next(i) >= lines.length ? "To the summary" : "Next not counted"}<ChevronRight aria-hidden className="size-4" /></Button>
      </div>
      {scan && <BarcodeScanner onCode={(c) => void onCode(c)} />}
      <details className="text-sm">
        <summary className="cursor-pointer text-accent">All items</summary>
        <ul className="mt-2 flex flex-col">
          {lines.map((l, k) => (
            <li key={l.item_id}>
              <button type="button" onClick={() => go(k)} className={cn("flex w-full justify-between rounded px-2 py-1.5 text-left hover:bg-surface-sunken", k === i && "font-semibold")}>
                <span>{l.name}</span><span className="text-muted">{l.done ? (l.counted == null ? "Skipped" : `${fmt(l.counted)} ${l.unit}`) : "—"}</span>
              </button>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
