"use client";
import * as React from "react";
import { Eye } from "lucide-react";
import { Banner, Button, Card, Checkbox, Field, Input, Textarea, buttonStyles, cn, useToast } from "@/components/ui";
import type { DocStyle } from "@/lib/services/doc-style";
import { saveStyleAction } from "./actions";

export function StyleForm({ initial, colors, canManage }: { initial: DocStyle; colors: { name: string; hex: string }[]; canManage: boolean }) {
  const toast = useToast();
  const [s, setS] = React.useState(initial);
  const [custom, setCustom] = React.useState(initial.accent && !colors.some((c) => c.hex === initial.accent) ? initial.accent : "");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [saved, setSaved] = React.useState(0);
  const [pending, start] = React.useTransition();
  const set = <K extends keyof DocStyle>(k: K, v: DocStyle[K]) => setS((x) => ({ ...x, [k]: v }));
  const swatch = (hex: string | null, name: string) => (
    <label key={name} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm", s.accent === hex ? "border-accent bg-accent-subtle" : "border-border")}>
      <input type="radio" name="accent" checked={s.accent === hex} onChange={() => { set("accent", hex); setCustom(""); }} disabled={!canManage} className="accent-(--ds-color-accent)" />
      <span aria-hidden className="size-5 rounded border border-border" style={{ background: hex ?? "transparent" }} />
      {name}
    </label>
  );
  return (
    <form
      aria-label="Invoice style"
      className="flex max-w-3xl flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await saveStyleAction(s);
          if (!r.ok) { setError(r); return; }
          toast({ tone: "success", title: "Invoice style saved" });
          setSaved((n) => n + 1);
        });
      }}
    >
      {error && error.field !== "accent" && <Banner tone="danger" title="Not saved">{error.message}</Banner>}
      <Card title="Colour">
        <div className="flex flex-col gap-3">
          <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-2">
            {swatch(null, "None (greys)")}
            {colors.map((c) => swatch(c.hex, c.name))}
          </div>
          <Field label="Or your own colour" help={`A hex code from your logo, like ${colors[1]?.hex ?? ""}. It has to be dark enough to read on white.`} error={error?.field === "accent" ? error.message : undefined} className="max-w-xs">
            <Input value={custom} placeholder={colors[1]?.hex} disabled={!canManage} onChange={(e) => { setCustom(e.target.value); set("accent", e.target.value.trim() || null); }} />
          </Field>
          <p className="text-xs text-muted">Used for the document title, the line under the column headings, the amount due, and the button in invoice emails.</p>
        </div>
      </Card>
      <Card title="What shows">
        <div className="flex flex-col gap-3">
          <Checkbox checked={s.showLogo} onCheckedChange={(v) => set("showLogo", v === true)} disabled={!canManage} label="Your logo" />
          <Checkbox checked={s.showAddress} onCheckedChange={(v) => set("showAddress", v === true)} disabled={!canManage} label="Your business address" />
          <Checkbox checked={s.showContact} onCheckedChange={(v) => set("showContact", v === true)} disabled={!canManage} label="Your email and phone" />
          <Checkbox checked={s.showTerms} onCheckedChange={(v) => set("showTerms", v === true)} disabled={!canManage} label="Payment terms (like Net 30)" />
          <Checkbox checked={s.showQtyRate} onCheckedChange={(v) => set("showQtyRate", v === true)} disabled={!canManage} label="Quantity and rate columns (off: just a description and amount)" />
        </div>
      </Card>
      <Card title="Footer">
        <Field label="Footer text (optional)" help="At the bottom of every invoice and receipt. For example: Make checks payable to …, or your licence number.">
          <Textarea value={s.footer ?? ""} onChange={(e) => set("footer", e.target.value || null)} maxLength={500} rows={3} disabled={!canManage} />
        </Field>
      </Card>
      <div className="flex flex-wrap gap-2">
        {canManage && <Button type="submit" loading={pending}>Save style</Button>}
        <a href={`/settings/invoice-style/sample?v=${saved}`} target="_blank" rel="noopener" className={buttonStyles({ variant: "secondary" })}><Eye aria-hidden className="size-4" />See a sample invoice</a>
      </div>
      {!canManage && <p className="text-sm text-muted">Only an admin can change the style.</p>}
    </form>
  );
}
