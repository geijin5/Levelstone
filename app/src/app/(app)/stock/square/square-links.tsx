"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { Banner, Button, Combobox, Field, Input, useToast, type ComboOption } from "@/components/ui";
import type { SquareItem, StockSquareState } from "@/lib/services/stock-square";
import { SquareSignInAgain } from "@/app/(app)/banking/connections/square-connect";
import { refreshCatalogAction, setLinksAction, syncNowAction } from "../actions";

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
const SKIPPED: Record<string, string> = {
  needs_scopes: "Square needs you to sign in again first",
  busy: "Square is being read already. Try again in a minute",
  no_links: "Link an item first",
  disconnected: "Square is disconnected",
  error: "Couldn’t reach Square. Try again in a minute",
};

export function SquareLinks({ state, stock, canWrite, tz }: { state: StockSquareState; stock: ComboOption[]; canWrite: boolean; tz: string }) {
  const router = useRouter();
  const toast = useToast();
  const [q, setQ] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const many = state.connections.length > 1;
  const shown = state.items.filter((i) => `${i.name} ${i.option_name ?? ""} ${i.sku ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const linked = shown.filter((i) => i.links.length), rest = shown.filter((i) => !i.links.length);

  async function act(key: string, fn: () => Promise<{ ok: boolean; message?: string; data?: unknown }>, ok: (d: Record<string, number | string>) => string) {
    setBusy(key);
    const r = await fn();
    setBusy(null);
    if (!r.ok) return toast({ tone: "danger", title: r.message ?? "That didn’t work" });
    const d = (r.data ?? {}) as Record<string, number | string>;
    if ("skipped" in d) toast({ tone: "warning", title: SKIPPED[d.skipped as string] ?? "Not done" });
    else toast({ tone: "success", title: ok(d) });
    router.refresh();
  }

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      {state.connections.map((c) => (
        <div key={c.id} className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold">{c.name}</p>
              <p className="text-sm text-muted">
                {c.orders_synced_at ? `Sales taken off up to ${new Date(c.orders_synced_at).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit", timeZone: tz || "UTC" })}` : "No sales taken off yet"}
                {" · "}{c.catalog ? `${c.catalog} items and add-ons read` : "items not read yet"}
              </p>
            </div>
            {canWrite && c.orders_error !== "scopes" && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" loading={busy === `cat-${c.id}`} onClick={() => act(`cat-${c.id}`, () => refreshCatalogAction(c.id), (d) => `Read ${d.entries} items and add-ons from Square`)}><RefreshCw aria-hidden className="size-4" />Read items from Square</Button>
                <Button size="sm" variant="secondary" loading={busy === `sync-${c.id}`} onClick={() => act(`sync-${c.id}`, () => syncNowAction(c.id), (d) => (d.moves ? `Took ${d.moves} sales off stock` : "No new sales to take off"))}>Take off sales now</Button>
              </div>
            )}
          </div>
          {c.orders_error === "scopes" && (
            <Banner tone="warning" title="Sign in to Square once more">
              <span className="block">Square was connected before Levelstone asked to see which items sell. Signing in again keeps everything already brought in and adds that.</span>
              {canWrite && <span className="mt-2 flex"><SquareSignInAgain id={c.id} name={c.name} /></span>}
            </Banner>
          )}
          {c.orders_error && c.orders_error !== "scopes" && <Banner tone="warning" title="Square didn’t answer the last time">Try “Take off sales now” in a minute.</Banner>}
        </div>
      ))}

      {state.items.length > 0 && (
        <>
          <Banner tone="info" title="How much each sale uses">
            Enter it in the item’s own unit. A Red Bull sold uses 1 can. If a tub of ice cream makes about 20 cones, a cone uses 0.05 of a tub. An add-on like “Add Red Bull” or a syrup flavor can be linked too.
            Sales count from when you link an item, so count what you have first.
          </Banner>
          <Field label="Find a Square item" className="max-w-sm"><Input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
          {linked.length > 0 && <Section title="Linked" items={linked} stock={stock} canWrite={canWrite} many={many} names={state.connections} />}
          <Section title={linked.length ? "Not linked" : "Square items"} items={rest} stock={stock} canWrite={canWrite} many={many} names={state.connections} />
        </>
      )}
    </div>
  );
}

function Section({ title, items, ...rest }: { title: string; items: SquareItem[]; stock: ComboOption[]; canWrite: boolean; many: boolean; names: StockSquareState["connections"] }) {
  if (!items.length) return null;
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="text-base font-semibold">{title}</h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {items.map((i) => <ItemRow key={`${i.connection_id}:${i.object_id}`} item={i} {...rest} />)}
      </ul>
    </section>
  );
}

function ItemRow({ item, stock, canWrite, many, names }: { item: SquareItem; stock: ComboOption[]; canWrite: boolean; many: boolean; names: StockSquareState["connections"] }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = React.useState(false);
  const [rows, setRows] = React.useState(() => item.links.map((l) => ({ item: l.stock_item_id as string | null, per: String(l.per_sale) })));
  const [error, setError] = React.useState<string | null>(null);
  const title = `${item.name}${item.option_name ? ` · ${item.option_name}` : ""}`;
  const save = async (links: { stockItemId: string; perSale: string | number }[]) => {
    const r = await setLinksAction({ connectionId: item.connection_id, objectId: item.object_id, links });
    if (!r.ok) return setError(r.message);
    setError(null);
    setEditing(false);
    toast({ tone: "success", title: links.length ? `${title} linked` : `${title} unlinked` });
    router.refresh();
  };
  return (
    <li className="flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">{title}{item.kind === "modifier" && <span className="ml-2 rounded bg-neutral-subtle px-1.5 py-0.5 text-xs font-normal text-muted">Add-on</span>}</p>
          <p className="text-sm text-muted">
            {item.links.length ? `Uses ${item.links.map((l) => `${fmt(l.per_sale)} ${l.unit} of ${l.name}`).join(", ")} each sale` : "Doesn’t take anything off"}
            {many && ` · ${names.find((n) => n.id === item.connection_id)?.name ?? ""}`}
          </p>
        </div>
        {canWrite && !editing && (
          <div className="flex flex-wrap gap-2">
            {item.match && <Button size="sm" onClick={() => void save([{ stockItemId: item.match!.id, perSale: 1 }])}>Link to {item.match.name}</Button>}
            <Button size="sm" variant="secondary" onClick={() => { setRows(item.links.length ? item.links.map((l) => ({ item: l.stock_item_id, per: String(l.per_sale) })) : [{ item: null, per: "1" }]); setEditing(true); }}>{item.links.length ? "Change" : "Link"}</Button>
          </div>
        )}
      </div>
      {editing && (
        <div className="flex flex-col gap-3">
          {error && <Banner tone="danger" title={error} />}
          {rows.map((r, k) => (
            <div key={k} className="flex flex-wrap items-end gap-2">
              <Field label="Uses up" className="min-w-48 flex-1"><Combobox label="Uses up" options={stock} value={r.item} onChange={(v) => setRows(rows.map((x, j) => (j === k ? { ...x, item: v } : x)))} placeholder="Choose a stock item" /></Field>
              <Field label="Each sale" className="w-28"><Input inputMode="decimal" value={r.per} onChange={(e) => setRows(rows.map((x, j) => (j === k ? { ...x, per: e.target.value } : x)))} className="num" /></Field>
              <Button variant="ghost" aria-label="Remove" onClick={() => setRows(rows.filter((_, j) => j !== k))}><Trash2 aria-hidden className="size-4" /></Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" onClick={() => setRows([...rows, { item: null, per: "1" }])}><Plus aria-hidden className="size-4" />Another item it uses</Button>
            <Button size="sm" onClick={() => { const l = rows.filter((x) => x.item); void save(l.map((x) => ({ stockItemId: x.item!, perSale: x.per }))); }}>Save</Button>
            <Button size="sm" variant="secondary" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </li>
  );
}
