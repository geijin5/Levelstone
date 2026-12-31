import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { refreshSquareCatalog } from "./stock-square";
import type { SquareStockApi } from "@/lib/banking/square";

/**
 * A printable price menu from Square's own prices: each Square item with its sizes and prices,
 * in sections the owner names (Ice cream, Loaded tea, Add-ons), in the order they choose. Items
 * are hidden by unticking them. The prices as last printed are remembered, so the page can say
 * what has changed since and the daily job can keep the prices fresh from Square.
 */

export type MenuPrice = { option: string | null; cents: number };
export type MenuItem = { name: string; section: string; shown: boolean; position: number; prices: MenuPrice[]; is_new: boolean; add_on: boolean };
export type MenuSettings = { title: string | null; footer: string | null; layout: "letter" | "sign"; printed_at: string | null };
export type PriceChange = { name: string; option: string | null; was: number | null; now: number | null };
export type PriceMenu = MenuSettings & { connected: boolean; items: MenuItem[]; sections: { name: string; items: MenuItem[] }[]; changes: PriceChange[]; never_printed: boolean };

type Snapshot = Record<string, number>;   // "item|option" → cents
const key = (name: string, option: string | null) => `${name}|${option ?? ""}`;
const snapshot = (items: MenuItem[]): Snapshot => Object.fromEntries(items.filter((i) => i.shown).flatMap((i) => i.prices.map((p) => [key(i.name, p.option), p.cents])));
const hashOf = (s: Snapshot) => createHash("sha256").update(JSON.stringify(Object.entries(s).sort())).digest("base64url");

export async function priceMenu(db: Queryable, companyId: string): Promise<PriceMenu> {
  const [settings, cat, chosen, conns] = await Promise.all([
    db.query<{ title: string | null; footer: string | null; layout: "letter" | "sign"; printed_at: string | null; printed_hash: string | null }>(
      `select title, footer, layout, printed_at::text, printed_hash from price_menus where company_id = $1`, [companyId]),
    // every priced variation and add-on Square knows, once per name and option (two connections can list the same)
    db.query<{ name: string; option: string | null; cents: string; kind: "variation" | "modifier" }>(
      `select distinct on (k.name, coalesce(k.option_name, ''), k.kind) k.name, k.option_name as option, k.price_cents::text as cents, k.kind
         from stock_square_catalog k join bank_connections c on c.id = k.connection_id and c.status <> 'disconnected'
        where k.company_id = $1 and k.price_cents is not null
        order by k.name, coalesce(k.option_name, ''), k.kind, k.seen_at desc`, [companyId]),
    db.query<{ item_name: string; section: string; shown: boolean; position: number }>(`select item_name, section, shown, position from price_menu_items where company_id = $1`, [companyId]),
    db.query<{ n: number }>(`select count(*)::int as n from bank_connections where company_id = $1 and provider = 'square' and status <> 'disconnected'`, [companyId]),
  ]);
  const s = settings.rows[0];
  const pick = new Map(chosen.rows.map((r) => [r.item_name, r]));
  const byName = new Map<string, MenuItem>();
  for (const r of cat.rows) {
    // an add-on's "option" is its list's name (Toppings): shown as its own item under that name
    const addOn = r.kind === "modifier";
    const name = r.name;
    let it = byName.get(name);
    if (!it) {
      const c = pick.get(name);
      it = { name, section: c?.section ?? (addOn ? (r.option ?? "Add-ons") : "Menu"), shown: c ? c.shown : !addOn, position: c?.position ?? 1000, prices: [], is_new: !c && chosen.rows.length > 0, add_on: addOn };
      byName.set(name, it);
    }
    it.prices.push({ option: addOn ? null : r.option, cents: Number(r.cents) });
  }
  for (const it of byName.values()) {
    it.prices.sort((a, b) => a.cents - b.cents || (a.option ?? "").localeCompare(b.option ?? ""));
    // the same price twice (an add-on in two lists): once
    it.prices = it.prices.filter((p, i, l) => i === l.findIndex((q) => q.option === p.option && q.cents === p.cents));
  }
  const items = [...byName.values()].sort((a, b) => a.section.localeCompare(b.section) || a.position - b.position || a.name.localeCompare(b.name));
  const order: string[] = [];
  for (const i of [...items].sort((a, b) => a.position - b.position)) if (i.shown && !order.includes(i.section)) order.push(i.section);
  const sections = order.map((name) => ({ name, items: items.filter((i) => i.shown && i.section === name).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)) }));

  // what has changed since it was printed
  const now = snapshot(items);
  let changes: PriceChange[] = [];
  const printed = s?.printed_hash ? await printedSnapshot(db, companyId) : null;
  if (printed && hashOf(now) !== s!.printed_hash) {
    const keys = new Set([...Object.keys(printed), ...Object.keys(now)]);
    changes = [...keys].filter((k) => printed[k] !== now[k]).sort().map((k) => {
      const [name, option] = k.split("|");
      return { name, option: option || null, was: printed[k] ?? null, now: now[k] ?? null };
    });
  }
  return {
    title: s?.title ?? null, footer: s?.footer ?? null, layout: s?.layout ?? "letter", printed_at: s?.printed_at ?? null,
    connected: conns.rows[0].n > 0, items, sections, changes, never_printed: !s?.printed_hash,
  };
}

/** the prices as last printed are kept beside the hash, so the change list can name them */
async function printedSnapshot(db: Queryable, companyId: string): Promise<Snapshot | null> {
  const r = (await db.query<{ v: Snapshot | null }>(`select (settings->'price_menu_printed') as v from companies where id = $1`, [companyId])).rows[0];
  return r?.v ?? null;
}

export const menuSettingsInput = z.object({
  title: z.string().trim().max(80).optional().transform((v) => v || null),
  footer: z.string().trim().max(200).optional().transform((v) => v || null),
  layout: z.enum(["letter", "sign"]).default("letter"),
});
export async function saveMenuSettings(db: Queryable, companyId: string, raw: z.input<typeof menuSettingsInput>): Promise<void> {
  const v = menuSettingsInput.parse(raw);
  await db.query(`insert into price_menus (company_id, title, footer, layout) values ($1,$2,$3,$4)
                  on conflict (company_id) do update set title = $2, footer = $3, layout = $4`, [companyId, v.title, v.footer, v.layout]);
}

export const menuItemsInput = z.array(z.object({
  name: z.string().min(1).max(200),
  section: z.string().trim().min(1, "Give each section a name").max(40, "40 characters at most"),
  shown: z.boolean(),
})).max(1000);
/** the whole list, in order: the position is the order given */
export async function saveMenuItems(db: Queryable, companyId: string, raw: z.input<typeof menuItemsInput>): Promise<void> {
  const list = menuItemsInput.parse(raw);
  await db.query(`insert into price_menus (company_id) values ($1) on conflict (company_id) do nothing`, [companyId]);
  for (const [i, it] of list.entries()) {
    await db.query(`insert into price_menu_items (company_id, item_name, section, shown, position) values ($1,$2,$3,$4,$5)
                    on conflict (company_id, item_name) do update set section = $3, shown = $4, position = $5`, [companyId, it.name, it.section, it.shown, i]);
  }
}

/** "I printed it": these prices are the ones on the wall now */
export async function markPrinted(db: Queryable, companyId: string): Promise<void> {
  const m = await priceMenu(db, companyId);
  const snap = snapshot(m.items);
  await db.query(`insert into price_menus (company_id, printed_at, printed_hash) values ($1, now(), $2)
                  on conflict (company_id) do update set printed_at = now(), printed_hash = $2`, [companyId, hashOf(snap)]);
  await db.query(`update companies set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('price_menu_printed', $2::jsonb) where id = $1`, [companyId, JSON.stringify(snap)]);
}

/** daily: read Square's prices again for every business that keeps a price menu */
export async function refreshMenuPrices(base: BaseDb, api?: SquareStockApi): Promise<{ read: number; failures: number }> {
  const conns = (await base.query<{ id: string }>(
    `select c.id from bank_connections c join price_menus m on m.company_id = c.company_id
      where c.provider = 'square' and c.status <> 'disconnected' and c.orders_error is distinct from 'scopes'`)).rows;
  let read = 0, failures = 0;
  for (const c of conns) {
    const r = await refreshSquareCatalog(base, c.id, api).catch((e: Error) => { console.error(`menu prices ${c.id}: ${e.message}`); return { skipped: "error" as const }; });
    if ("entries" in r) read++; else if ("skipped" in r && r.skipped !== "busy") failures++;
  }
  return { read, failures };
}
