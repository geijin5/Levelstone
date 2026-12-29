"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink } from "lucide-react";
import { Banner, Button, Card, Checkbox, Field, Input, Select, Table, TBody, Td, Th, THead, Tr, useToast } from "@/components/ui";
import type { MenuItem, MenuSettings } from "@/lib/services/stock-menu";
import { newMenuLinkAction, saveMenuAction, setMenuItemAction } from "../actions";

function Snippet({ label, code }: { label: string; code: string }) {
  const toast = useToast();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">{label}</p>
        <Button size="sm" variant="secondary" onClick={async () => {
          try { await navigator.clipboard.writeText(code); toast({ tone: "success", title: "Copied. Paste it into your website." }); }
          catch { toast({ tone: "danger", title: "Couldn’t copy here. Select the code and copy it instead." }); }
        }}><Copy aria-hidden className="size-4" />Copy</Button>
      </div>
      <pre className="overflow-x-auto rounded-md bg-surface-sunken p-3 text-xs"><code>{code}</code></pre>
    </div>
  );
}

function ItemRow({ item, canWrite, groups }: { item: MenuItem; canWrite: boolean; groups: string[] }) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = React.useState({ onMenu: item.on_menu, menuName: item.menu_name ?? "", menuGroup: item.menu_group ?? "" });
  const save = async (next = v) => {
    const r = await setMenuItemAction(item.id, next);
    if (!r.ok) return toast({ tone: "danger", title: r.message });
    router.refresh();
  };
  const blur = () => { if (v.menuName !== (item.menu_name ?? "") || v.menuGroup !== (item.menu_group ?? "")) void save(); };
  return (
    <Tr>
      <Td className="w-10">
        <Checkbox aria-label={`Show ${item.name} on the website`} disabled={!canWrite} checked={v.onMenu}
          onCheckedChange={(c) => { const next = { ...v, onMenu: c === true }; setV(next); void save(next); }} />
      </Td>
      <Td className="max-w-48"><span className="font-semibold">{item.name}</span></Td>
      <Td><Input aria-label={`Name on the website for ${item.name}`} value={v.menuName} placeholder={item.name} disabled={!canWrite || !v.onMenu} maxLength={60}
        onChange={(e) => setV({ ...v, menuName: e.target.value })} onBlur={blur} /></Td>
      <Td className="hidden md:table-cell"><Input aria-label={`Section for ${item.name}`} value={v.menuGroup} placeholder="Ice cream, Loaded teas…" disabled={!canWrite || !v.onMenu} maxLength={40} list="menu-groups"
        onChange={(e) => setV({ ...v, menuGroup: e.target.value })} onBlur={blur} />
        <datalist id="menu-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist></Td>
      <Td>{item.available ? <span className="text-sm text-success">Available</span> : <span className="text-sm font-semibold text-danger">Sold out</span>}</Td>
    </Tr>
  );
}

/** turning the website menu on, choosing what's on it, and the code for the website */
export function MenuSetup({ settings, locations, origin, canWrite }: { settings: MenuSettings; locations: { id: string; name: string }[]; origin: string; canWrite: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const save = async (enabled: boolean, locationId: string | null) => {
    setBusy(true);
    const r = await saveMenuAction({ enabled, locationId });
    setBusy(false);
    if (!r.ok) return toast({ tone: "danger", title: r.message });
    router.refresh();
  };
  const on = settings.token && settings.enabled;
  const script = settings.token ? `<script src="${origin}/menu/${settings.token}/widget.js" defer></script>` : "";
  const groups = [...new Set(settings.items.map((i) => i.menu_group).filter((g): g is string => !!g))];
  const onMenu = settings.items.filter((i) => i.on_menu);
  const example = onMenu[0]?.menu_name ?? onMenu[0]?.name ?? "Vanilla";

  if (!settings.token) {
    return (
      <Card className="max-w-2xl">
        <div className="flex flex-col gap-3 text-sm">
          <p>Your website can mark a flavor <strong>Sold out</strong> by itself when Stock runs out, and show it again when you restock. You paste a few lines of code into your website once.</p>
          <p className="text-muted">Only the names you choose and “available” or “sold out” are shared, never how many you have.</p>
          {canWrite && <Button className="self-start" loading={busy} onClick={() => void save(true, locations[0]?.id ?? null)}>Turn on the website menu</Button>}
        </div>
      </Card>
    );
  }
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      {!settings.enabled && <Banner tone="warning" title="The website menu is paused">Your website shows the menu as it last loaded until you turn it back on.</Banner>}
      <div className="flex flex-wrap items-end gap-4">
        {locations.length > 0 && (
          <Field label="Which shop’s stock" className="min-w-48">
            <Select value={settings.location_id ?? ""} disabled={!canWrite} onChange={(e) => void save(settings.enabled, e.target.value || null)}>
              <option value="">All shops together</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
        )}
        {canWrite && <Button variant="secondary" loading={busy} onClick={() => void save(!settings.enabled, settings.location_id)}>{settings.enabled ? "Pause" : "Turn back on"}</Button>}
        {on && <a href={`${origin}/menu/${settings.token}`} target="_blank" rel="noreferrer" className="mb-2 flex items-center gap-1 text-sm text-accent underline underline-offset-2">See what the website gets<ExternalLink aria-hidden className="size-3.5" /></a>}
      </div>

      <section aria-labelledby="h-menu-items" className="flex flex-col gap-2">
        <h2 id="h-menu-items" className="text-base font-semibold">What’s on the website</h2>
        <p className="text-sm text-muted">Tick each item to show. An item is sold out when there’s none left{settings.location_id ? " at that shop" : ""}.</p>
        {settings.items.length === 0 ? <p className="text-sm text-muted">Add items in Stock first.</p> : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <caption className="sr-only">Stock items and how they show on the website</caption>
              <THead><tr><Th><span className="sr-only">On the website</span></Th><Th>Stock item</Th><Th>Name on the website</Th><Th className="hidden md:table-cell">Section</Th><Th>Now</Th></tr></THead>
              <TBody>{settings.items.map((i) => <ItemRow key={i.id} item={i} canWrite={canWrite} groups={groups} />)}</TBody>
            </Table>
          </div>
        )}
      </section>

      <section aria-labelledby="h-code" className="flex flex-col gap-4">
        <h2 id="h-code" className="text-base font-semibold">Put it on your website</h2>
        <Snippet label="A. Let Levelstone show the list" code={`<div data-levelstone-menu></div>\n${script}`} />
        <Snippet label="B. Or mark your own menu" code={`<li data-levelstone-item="${example}">${example}</li>\n<!-- …the rest of your menu… -->\n${script}`} />
        <Snippet label="C. Flavor of the week (with A or B)" code={`<div data-levelstone-feature></div>`} />
        <div className="flex flex-col gap-2 text-sm">
          <p><strong>On cPanel:</strong> File Manager → public_html → your menu page (often <code>menu.html</code> or <code>index.html</code>) → Edit. Paste A where the list should go, or add <code>{`data-levelstone-item="…"`}</code> to each flavor line for B, and paste the <code>&lt;script&gt;</code> line once, just before <code>&lt;/body&gt;</code>. Save.</p>
          <p><strong>WordPress on cPanel:</strong> edit the menu page and add a <em>Custom HTML</em> block with A.</p>
          <p><strong>GoDaddy Website Builder:</strong> add an <em>HTML</em> section with A.</p>
          <p className="text-muted">Names in B must match the names here. The website checks again every two minutes. With A, add <code>{`data-group="Ice cream"`}</code> to show one section, or <code>{`data-show-sold-out="no"`}</code> to leave sold-out items off.</p>
        </div>
        {canWrite && (
          <Button variant="ghost" className="self-start" onClick={async () => {
            if (!confirm("Make a new link? The code on your website stops working until you paste the new code.")) return;
            const r = await newMenuLinkAction();
            if (!r.ok) return toast({ tone: "danger", title: r.message });
            toast({ tone: "success", title: "New link made. Paste the new code into your website." });
            router.refresh();
          }}>Make a new link</Button>
        )}
      </section>
    </div>
  );
}
