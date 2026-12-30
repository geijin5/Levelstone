"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, Printer } from "lucide-react";
import { Banner, Button, Checkbox, Field, Input, Select, Textarea, useToast } from "@/components/ui";
import { useStored } from "@/components/app/use-stored";
import { allergenLabel } from "@/lib/allergens";
import { LABEL_SIZES } from "@/lib/stock/label";
import { pintLabelSvg, type PintLabelSpec } from "@/lib/stock/pint-label";
import { labelPng, printLabels, saveLabelFiles, svgUrl } from "@/lib/stock/label-print";
import type { LabelCard } from "@/lib/services/recipes";
import { saveLabelIngredientsAction } from "@/app/(app)/recipes/actions";

const SIZES = [
  { key: "half", text: "½ pint (8 fl oz) 237 mL" },
  { key: "pint", text: "1 pint (16 fl oz) 473 mL" },
  { key: "quart", text: "1 quart (32 fl oz) 946 mL" },
  { key: "half-gallon", text: "½ gallon (64 fl oz) 1.89 L" },
];
// labels big enough for an ingredient list
const PAPER = LABEL_SIZES.filter((s) => s.w >= 40 && s.h >= 25);
const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const md = (s: string) => `${s.slice(5, 7)}/${s.slice(8, 10)}`;

export function TakeHomeLabels({ cards, today, maker, canEdit }: { cards: LabelCard[]; today: string; maker: string; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [paper, setPaper] = useStored("levelstone_pint_label_size", "76x51");
  const [sizeKey, setSizeKey] = useStored("levelstone_pint_size", "pint");
  const [id, setId] = React.useState(cards[0].id);
  const card = cards.find((c) => c.id === id) ?? cards[0];
  const [ingredients, setIngredients] = React.useState(card.label_ingredients ?? "");
  const [made, setMade] = React.useState(today);
  const [days, setDays] = React.useState(String(card.shelf_days ?? 14));
  const [keep, setKeep] = React.useState(true);
  const [copies, setCopies] = React.useState("1");
  const [note, setNote] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const p = PAPER.find((x) => x.key === paper) ?? PAPER.find((x) => x.key === "76x51")!;
  const n = Math.min(200, Math.max(0, Math.floor(Number(copies) || 0)));
  const d = Math.floor(Number(days));
  const spec: PintLabelSpec = {
    name: card.name, size: SIZES.find((s) => s.key === sizeKey)?.text ?? SIZES[1].text,
    ingredients: ingredients.trim() || null,
    contains: card.allergens.filter((a) => a !== "caffeine").map(allergenLabel),
    mayContain: card.may_contain.filter((a) => a !== "caffeine").map(allergenLabel),
    made: made ? md(made) : null, useBy: made && d > 0 ? md(addDays(made, d)) : null,
    keep: keep ? "Keep frozen" : null, maker, w: p.w, h: p.h,
  };
  const svg = pintLabelSvg(spec);
  const changed = (ingredients.trim() || null) !== (card.label_ingredients ?? null);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Flavor"><Select value={id} onChange={(e) => { const c = cards.find((x) => x.id === e.target.value) ?? cards[0]; setId(c.id); setIngredients(c.label_ingredients ?? ""); setDays(String(c.shelf_days ?? 14)); }}>{cards.map((c) => <option key={c.id} value={c.id}>{c.name}{c.size ? ` (${c.size})` : ""}</option>)}</Select></Field>
        <Field label="Container"><Select value={sizeKey} onChange={(e) => setSizeKey(e.target.value)}>{SIZES.map((s) => <option key={s.key} value={s.key}>{s.text}</option>)}</Select></Field>
        <Field label="Label size"><Select value={p.key} onChange={(e) => setPaper(e.target.value)}>{PAPER.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Made on"><Input type="date" value={made} onChange={(e) => setMade(e.target.value)} className="num" /></Field>
          <Field label="Best within (days)"><Input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, "").slice(0, 3))} className="num" /></Field>
        </div>
        <Field label="Ingredients, as they go on the label" className="sm:col-span-2" help={canEdit ? "Saved on the recipe card for next time. Largest amount first, like: Cream, milk, sugar, mango purée, egg yolks." : "The owner sets this on the recipe card."}>
          <Textarea rows={3} value={ingredients} maxLength={1000} readOnly={!canEdit} onChange={(e) => setIngredients(e.target.value)} placeholder="Cream, milk, sugar, mango purée, egg yolks" />
        </Field>
        {canEdit && changed && (
          <Button size="sm" variant="secondary" className="self-start" loading={saving} onClick={async () => {
            setSaving(true);
            const r = await saveLabelIngredientsAction(card.id, ingredients);
            setSaving(false);
            if (!r.ok) return toast({ tone: "danger", title: r.message });
            toast({ tone: "success", title: `Saved on the ${card.name} card` });
            router.refresh();
          }}>Save the ingredients on the card</Button>
        )}
        <Checkbox label="Print “Keep frozen”" checked={keep} onCheckedChange={(v) => setKeep(v === true)} className="sm:col-span-2" />
      </div>
      {!card.allergens.length && !card.may_contain.length && <Banner tone="warning" title={`No allergens are marked on the ${card.name} card`}>Check the card before printing: most ice cream contains milk. Mark them on the recipe card and they print here.</Banner>}

      <div className="flex flex-col gap-2">
        <p className="text-xs text-muted">Preview</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- a label drawn in the browser */}
        <img src={svgUrl(svg)} alt={`Take-home label for ${card.name}`} className="h-auto max-w-full self-start rounded-sm border border-border bg-white" style={{ width: `${Math.min(p.w * 5, 600)}px` }} />
      </div>

      {note && <Banner tone="warning" title={note} />}
      <div className="flex flex-wrap items-end gap-2">
        <Field label="How many"><Input inputMode="numeric" value={copies} onChange={(e) => setCopies(e.target.value.replace(/\D/g, "").slice(0, 3))} className="num w-20 text-center" /></Field>
        <Button onClick={() => setNote(printLabels(Array.from({ length: n }, () => svg), p.w, p.h))} disabled={!n}><Printer aria-hidden className="size-4" />Print {n || ""} {n === 1 ? "label" : "labels"}</Button>
        <Button variant="secondary" onClick={async () => { setNote(null); await saveLabelFiles([new File([await labelPng(svg, p.w, p.h)], `${card.name.replace(/[^\w-]+/g, "-")}-take-home.png`, { type: "image/png" })]); }}><Download aria-hidden className="size-4" />Save as an image for the Nelko app</Button>
      </div>
      <p className="text-sm text-muted">The label lists what’s marked on the recipe card. Caffeine isn’t a labelled allergen, so it’s left off. Check your state’s rules for food you package yourself; most ask for the name, amount, ingredients, allergens and who made it, which this label has.</p>
    </div>
  );
}
