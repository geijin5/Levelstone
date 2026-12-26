"use client";
import * as React from "react";
import { Download, Printer } from "lucide-react";
import { Banner, Button, Checkbox, Field, Input, Select } from "@/components/ui";
import { useStored } from "@/components/app/use-stored";
import { LABEL_SIZES, labelSvg, type LabelSpec } from "@/lib/stock/label";

type Item = { id: string; name: string; madeHere: boolean; shelfDays: number | null; codes: { code: string; label: string | null }[] };
type Row = { copies: string; code: string };
const SIZE_KEY = "levelstone_label_size";
const DPI = 203; // Nelko thermal printers

const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const md = (s: string) => `${s.slice(5, 7)}/${s.slice(8, 10)}`;
const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** a label as a PNG at the printer's resolution, for the Nelko phone app */
async function png(spec: LabelSpec): Promise<Blob> {
  const img = new Image();
  img.src = svgUrl(labelSvg(spec, DPI));
  await img.decode();
  const c = document.createElement("canvas");
  c.width = Math.round((spec.w / 25.4) * DPI);
  c.height = Math.round((spec.h / 25.4) * DPI);
  const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((r, no) => c.toBlob((b) => (b ? r(b) : no(new Error("no image"))), "image/png"));
}

export function LabelPrinter({ items, today, preselect }: { items: Item[]; today: string; preselect: string | null }) {
  const [stored, setStored] = useStored(SIZE_KEY, "50x25");
  const isCustom = stored.startsWith("custom:");
  const size = isCustom ? "custom" : LABEL_SIZES.some((x) => x.key === stored) ? stored : "50x25";
  const [cw = "50", ch = "25"] = isCustom ? stored.slice(7).split("x") : [];
  const custom = { w: cw, h: ch };
  const setCustom = (c: { w: string; h: string }) => setStored(`custom:${c.w.replace(/x/g, "")}x${c.h.replace(/x/g, "")}`);
  const [made, setMade] = React.useState(today);
  const [dates, setDates] = React.useState(true);
  const [rows, setRows] = React.useState<Record<string, Row>>(() =>
    Object.fromEntries(items.map((i) => [i.id, { copies: i.id === preselect ? "1" : "0", code: i.codes[0].code }])));
  const [note, setNote] = React.useState<string | null>(null);


  const preset = LABEL_SIZES.find((x) => x.key === size);
  const w = preset?.w ?? Math.min(150, Math.max(15, Number(custom.w) || 50));
  const h = preset?.h ?? Math.min(200, Math.max(10, Number(custom.h) || 25));
  const specFor = (i: Item): LabelSpec => {
    const detail = dates && i.madeHere ? [`Made ${md(made)}`, i.shelfDays ? `Use by ${md(addDays(made, i.shelfDays))}` : null].filter(Boolean).join(" · ") : null;
    return { name: i.name, code: rows[i.id].code, detail, w, h };
  };
  const chosen = items.filter((i) => Number(rows[i.id].copies) > 0);
  const count = chosen.reduce((n, i) => n + Math.min(500, Math.floor(Number(rows[i.id].copies))), 0);
  const first = chosen[0] ?? items.find((i) => i.id === preselect) ?? items[0];

  function print() {
    const labels = chosen.flatMap((i) => Array.from({ length: Math.min(500, Math.floor(Number(rows[i.id].copies))) }, () => labelSvg(specFor(i), DPI)));
    const win = window.open("", "_blank");
    if (!win) return setNote("Your browser blocked the print window. Allow pop-ups for this site and try again.");
    win.document.write(`<!doctype html><html><head><title>Labels</title><style>
      @page { size: ${w}mm ${h}mm; margin: 0 }
      html, body { margin: 0; padding: 0 }
      img { display: block; width: ${w}mm; height: ${h}mm; break-after: page; page-break-after: always }
      img:last-child { break-after: auto; page-break-after: auto }
    </style></head><body>${labels.map((s) => `<img alt="" src="${svgUrl(s)}">`).join("")}</body></html>`);
    win.document.close();
    win.addEventListener("load", () => { win.focus(); win.print(); });
    setTimeout(() => { try { win.focus(); win.print(); } catch { /* already printing */ } }, 800);
  }

  async function saveImages() {
    setNote(null);
    const files = await Promise.all(chosen.map(async (i) => new File([await png(specFor(i))], `${i.name.replace(/[^\w-]+/g, "-")}-${rows[i.id].code}.png`, { type: "image/png" })));
    const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
    if (nav.canShare?.({ files }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try { await navigator.share({ files, title: "Labels" }); return; } catch { /* closed the share sheet */ return; }
    }
    for (const f of files) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
  }

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Label size" className="sm:col-span-2">
          <Select value={size} onChange={(e) => (e.target.value === "custom" ? setCustom(custom) : setStored(e.target.value))}>
            {LABEL_SIZES.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
            <option value="custom">Another size</option>
          </Select>
        </Field>
        <Field label="Made on" help="For the dates on the label"><Input type="date" value={made} onChange={(e) => setMade(e.target.value || today)} className="num" /></Field>
        {size === "custom" && (
          <div className="grid grid-cols-2 gap-3 sm:col-span-2">
            <Field label="Width (mm)"><Input inputMode="decimal" value={custom.w} onChange={(e) => setCustom({ ...custom, w: e.target.value })} className="num" /></Field>
            <Field label="Height (mm)"><Input inputMode="decimal" value={custom.h} onChange={(e) => setCustom({ ...custom, h: e.target.value })} className="num" /></Field>
          </div>
        )}
        <Checkbox label="Print the made and use-by dates" checked={dates} onCheckedChange={(v) => setDates(v === true)} className="sm:col-span-3" />
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-xs text-muted">Preview</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- a label drawn in the browser */}
        <img src={svgUrl(labelSvg(specFor(first), DPI))} alt={`Label for ${first.name}, barcode ${rows[first.id].code}`} className="h-auto max-w-full self-start rounded-sm border border-border bg-white" style={{ width: `${Math.min(w * 4, 600)}px` }} />
      </div>

      <fieldset className="flex flex-col divide-y divide-border rounded-lg border border-border">
        <legend className="sr-only">How many of each</legend>
        {items.map((i) => (
          <div key={i.id} className="flex flex-wrap items-end gap-3 p-3">
            <div className="min-w-40 flex-1">
              <p className="font-semibold">{i.name}</p>
              {i.codes.length === 1 && <p className="num text-sm text-muted">{i.codes[0].code}</p>}
            </div>
            {i.codes.length > 1 && (
              <Field label="Barcode"><Select value={rows[i.id].code} onChange={(e) => setRows({ ...rows, [i.id]: { ...rows[i.id], code: e.target.value } })}>
                {i.codes.map((c) => <option key={c.code} value={c.code}>{c.code}{c.label ? ` (${c.label})` : ""}</option>)}
              </Select></Field>
            )}
            <Field label={`Labels for ${i.name}`} hideLabel>
              <div className="flex items-center gap-2">
                <Input aria-label={`How many labels for ${i.name}`} inputMode="numeric" value={rows[i.id].copies} onChange={(e) => setRows({ ...rows, [i.id]: { ...rows[i.id], copies: e.target.value.replace(/\D/g, "").slice(0, 3) } })} className="num w-20 text-center" />
                <span className="text-sm text-muted">labels</span>
              </div>
            </Field>
          </div>
        ))}
      </fieldset>

      {note && <Banner tone="warning" title={note} />}
      <div className="flex flex-wrap gap-2">
        <Button onClick={print} disabled={!count}><Printer aria-hidden className="size-4" />Print {count || ""} {count === 1 ? "label" : "labels"}</Button>
        <Button variant="secondary" onClick={() => void saveImages()} disabled={!count}><Download aria-hidden className="size-4" />Save as images for the Nelko app</Button>
      </div>
      <div className="flex flex-col gap-2 text-sm text-muted">
        <p><strong className="text-fg">From a computer:</strong> choose Print, pick your Nelko printer, and set the paper size to the label size. Turn off headers and footers and set margins to none if the print window offers them.</p>
        <p><strong className="text-fg">From a phone:</strong> Save as images, then in the Nelko app add a picture to a label of the same size and print as many as you need.</p>
      </div>
    </div>
  );
}
