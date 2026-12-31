"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, RefreshCw } from "lucide-react";
import { Button, Checkbox, Field, Input, Select, formatMoney, useToast } from "@/components/ui";
import type { MenuItem, MenuSettings } from "@/lib/services/price-menu";
import { markPrintedAction, readPricesAction, saveMenuItemsAction, saveMenuSettingsAction } from "./actions";

export function MenuActions({ connected }: { connected: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      {connected && <Button variant="secondary" loading={busy === "read"} onClick={async () => {
        setBusy("read"); const r = await readPricesAction(); setBusy(null);
        if (!r.ok) return toast({ tone: "danger", title: r.message });
        toast({ tone: "success", title: `Read ${r.data} items and add-ons from Square` }); router.refresh();
      }}><RefreshCw aria-hidden className="size-4" />Read prices from Square</Button>}
      <Button variant="secondary" onClick={() => window.print()}>Print</Button>
      <Button variant="ghost" loading={busy === "done"} onClick={async () => {
        setBusy("done"); const r = await markPrintedAction(); setBusy(null);
        if (!r.ok) return toast({ tone: "danger", title: r.message });
        toast({ tone: "success", title: "Marked as printed: you’ll see here when a price changes" }); router.refresh();
      }}>I printed it</Button>
    </div>
  );
}

export function MenuEditor({ items, settings }: { items: MenuItem[]; settings: MenuSettings }) {
  const router = useRouter();
  const toast = useToast();
  const [list, setList] = React.useState(() => [...items].sort((a, b) => a.position - b.position || a.section.localeCompare(b.section) || a.name.localeCompare(b.name)));
  const [s, setS] = React.useState({ title: settings.title ?? "", footer: settings.footer ?? "", layout: settings.layout });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const sections = [...new Set(list.map((i) => i.section))];
  const move = (i: number, by: -1 | 1) => setList((l) => { const n = [...l]; const j = i + by; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const set = (i: number, patch: Partial<MenuItem>) => setList((l) => l.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  return (
    <div className="flex flex-col gap-6 print:hidden">
      <form aria-label="Menu look" className="grid gap-3 sm:grid-cols-3" onSubmit={async (ev) => {
        ev.preventDefault(); setBusy("look");
        const r = await saveMenuSettingsAction(s); setBusy(null);
        if (!r.ok) return toast({ tone: "danger", title: r.message });
        toast({ tone: "success", title: "Saved" }); router.refresh();
      }}>
        <Field label="Title (optional)"><Input value={s.title} maxLength={80} onChange={(e) => setS({ ...s, title: e.target.value })} placeholder="Your business name" /></Field>
        <Field label="Size"><Select value={s.layout} onChange={(e) => setS({ ...s, layout: e.target.value as "letter" | "sign" })}><option value="letter">Letter page, two columns</option><option value="sign">Big sign, one column</option></Select></Field>
        <Field label="Line at the bottom (optional)"><Input value={s.footer} maxLength={200} onChange={(e) => setS({ ...s, footer: e.target.value })} placeholder="Ask about our allergen chart" /></Field>
        <Button type="submit" size="sm" variant="secondary" className="self-start" loading={busy === "look"}>Save the look</Button>
      </form>
      <form aria-label="What’s on the menu" className="flex flex-col gap-3" onSubmit={async (ev) => {
        ev.preventDefault(); setBusy("items");
        const r = await saveMenuItemsAction(list.map((i) => ({ name: i.name, section: i.section, shown: i.shown }))); setBusy(null);
        if (!r.ok) return setErr(r.message);
        setErr(null); toast({ tone: "success", title: "Menu saved" }); router.refresh();
      }}>
        <p className="text-sm text-muted">Untick what shouldn’t be on it. Type a section to group items (like Ice cream, Loaded tea, Add-ons). Sections print in the order their first item comes.</p>
        <datalist id="menu-sections">{sections.map((x) => <option key={x} value={x} />)}</datalist>
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border" aria-label="Square items">
          {list.map((i, k) => (
            <li key={i.name} className="flex flex-wrap items-center gap-3 p-2">
              <Checkbox checked={i.shown} onCheckedChange={(v) => set(k, { shown: v === true })} label={i.name} />
              {i.is_new && <span className="rounded bg-accent-subtle px-1.5 text-xs">New in Square</span>}
              <span className="text-sm text-muted tabular-nums">{i.prices.map((p) => `${p.option ? `${p.option} ` : ""}${formatMoney(p.cents)}`).join(", ")}</span>
              <span className="ml-auto flex items-center gap-1">
                <Input aria-label={`Section for ${i.name}`} list="menu-sections" className="w-36" value={i.section} maxLength={40} onChange={(e) => set(k, { section: e.target.value })} />
                <Button type="button" size="sm" variant="ghost" aria-label={`Move ${i.name} up`} disabled={k === 0} onClick={() => move(k, -1)}><ArrowUp aria-hidden className="size-4" /></Button>
                <Button type="button" size="sm" variant="ghost" aria-label={`Move ${i.name} down`} disabled={k === list.length - 1} onClick={() => move(k, 1)}><ArrowDown aria-hidden className="size-4" /></Button>
              </span>
            </li>
          ))}
        </ul>
        {err && <p role="alert" className="text-sm text-danger">{err}</p>}
        <Button type="submit" className="self-start" loading={busy === "items"}>Save the menu</Button>
      </form>
    </div>
  );
}
