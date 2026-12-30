import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * The website menu: which stock items the shop's own website lists, under what name and section,
 * and whether each is in stock. The website loads a small script from /menu/<token>/widget.js that
 * reads /menu/<token> and marks items sold out. Only names and yes/no leave Levelstone.
 */

export type MenuItem = { id: string; name: string; unit: string; on_menu: boolean; menu_name: string | null; menu_group: string | null; on_hand: number; available: boolean };
export type Feature = { name: string; note: string | null; until: string };
export type MenuSettings = { token: string | null; enabled: boolean; location_id: string | null; items: MenuItem[]; feature: Feature | null };

const token = () => randomBytes(24).toString("base64url");

/** in stock when there's any left at the shop the menu shows (or across all of them) */
export async function menuItems(db: Queryable, companyId: string, locationId: string | null, onlyMenu: boolean): Promise<MenuItem[]> {
  const r = await db.query<Omit<MenuItem, "on_hand" | "available"> & { on_hand: string }>(
    `select i.id, i.name, i.unit, i.on_menu, i.menu_name, i.menu_group,
            coalesce((select sum(m.qty) from stock_moves m where m.stock_item_id = i.id and ($2::uuid is null or m.location_id = $2::uuid)), 0)::text as on_hand
       from stock_items i where i.company_id = $1 and i.is_active and ($3 = false or i.on_menu)
      order by lower(coalesce(i.menu_group, '')), lower(coalesce(i.menu_name, i.name))`, [companyId, locationId, onlyMenu]);
  return r.rows.map((x) => ({ ...x, on_hand: Number(x.on_hand), available: Number(x.on_hand) > 0 }));
}

export async function menuSettings(db: Queryable, companyId: string): Promise<MenuSettings> {
  const m = (await db.query<{ token: string; enabled: boolean; location_id: string | null; feature_name: string | null; feature_note: string | null; feature_until: string | null }>(
    `select token, enabled, location_id, feature_name, feature_note, feature_until::text from stock_menus where company_id = $1`, [companyId])).rows[0];
  return {
    token: m?.token ?? null, enabled: m?.enabled ?? false, location_id: m?.location_id ?? null, items: await menuItems(db, companyId, m?.location_id ?? null, false),
    feature: m?.feature_name && m.feature_until ? { name: m.feature_name, note: m.feature_note, until: m.feature_until } : null,
  };
}

export const menuInput = z.object({ enabled: z.boolean(), locationId: z.string().uuid().nullable().default(null) });

/** turns the feed on or off and picks its shop; the first time makes its link */
export async function saveMenu(db: Queryable, companyId: string, raw: z.input<typeof menuInput>): Promise<string> {
  const s = menuInput.parse(raw);
  if (s.locationId && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [s.locationId, companyId])).rows.length) throw new UserError("Choose a shop");
  const r = await db.query<{ token: string }>(
    `insert into stock_menus (company_id, token, enabled, location_id) values ($1,$2,$3,$4)
     on conflict (company_id) do update set enabled = excluded.enabled, location_id = excluded.location_id, token = coalesce(stock_menus.token, excluded.token) returning token`,
    [companyId, token(), s.enabled, s.locationId]);
  return r.rows[0].token;
}

/** a new link: the old one stops working, so the website's code needs pasting again */
export async function newMenuLink(db: Queryable, companyId: string): Promise<string> {
  const r = await db.query<{ token: string }>(`update stock_menus set token = $2 where company_id = $1 returning token`, [companyId, token()]);
  if (!r.rows.length) throw new UserError("Turn the website menu on first");
  return r.rows[0].token;
}

export const menuItemInput = z.object({
  onMenu: z.boolean(),
  menuName: z.string().trim().max(60, "Keep it under 60 characters").optional().transform((v) => v || null),
  menuGroup: z.string().trim().max(40, "Keep it under 40 characters").optional().transform((v) => v || null),
});
export async function setMenuItem(db: Queryable, companyId: string, id: string, raw: z.input<typeof menuItemInput>): Promise<void> {
  const s = menuItemInput.parse(raw);
  const r = await db.query(`update stock_items set on_menu = $3, menu_name = $4, menu_group = $5 where id = $1 and company_id = $2 returning id`, [id, companyId, s.onMenu, s.menuName, s.menuGroup]);
  if (!r.rows.length) throw new UserError("That item isn’t there any more");
}

export type PublicMenu = { updated: string; groups: { name: string; items: { name: string; available: boolean }[] }[]; feature: { name: string; note: string | null; until: string } | null };

/** what the website sees, by the link's token; null when it's wrong or turned off. Server only */
export async function publicMenu(base: BaseDb, tok: string): Promise<PublicMenu | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(tok)) return null;
  const m = (await base.query<{ company_id: string; location_id: string | null; feature_name: string | null; feature_note: string | null; feature_until: string | null; today: string }>(
    `select s.company_id, s.location_id, s.feature_name, s.feature_note, s.feature_until::text, (now() at time zone c.timezone)::date::text as today
       from stock_menus s join companies c on c.id = s.company_id where s.token = $1 and s.enabled`, [tok])).rows[0];
  if (!m) return null;
  const groups = new Map<string, { name: string; available: boolean }[]>();
  for (const i of await menuItems(base, m.company_id, m.location_id, true)) {
    const g = i.menu_group ?? "";
    groups.set(g, [...(groups.get(g) ?? []), { name: i.menu_name ?? i.name, available: i.available }]);
  }
  const feature = m.feature_name && m.feature_until && m.feature_until >= m.today ? { name: m.feature_name, note: m.feature_note, until: m.feature_until } : null;
  return { updated: new Date().toISOString(), groups: [...groups].map(([name, list]) => ({ name, items: list })), feature };
}

// ── flavor of the week ───────────────────────────────────────────────────────────────────────

export const featureInput = z.object({
  name: z.string().trim().min(1, "Name the flavor").max(60),
  note: z.string().trim().max(200).optional().nullable().transform((v) => v || null),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the last day"),
});
/** the flavor the website shows as flavor of the week, until a day. Doesn't turn the website menu on: it shows once that's on */
export async function setFeature(db: Queryable, companyId: string, raw: z.input<typeof featureInput>, today: string): Promise<void> {
  const v = featureInput.parse(raw);
  if (v.until < today) throw new UserError("Choose today or a later day", "until");
  await db.query(
    `insert into stock_menus (company_id, token, enabled, feature_name, feature_note, feature_until) values ($1,null,false,$2,$3,$4)
     on conflict (company_id) do update set feature_name = $2, feature_note = $3, feature_until = $4`, [companyId, v.name, v.note, v.until]);
}
export async function clearFeature(db: Queryable, companyId: string): Promise<void> {
  await db.query(`update stock_menus set feature_name = null, feature_note = null, feature_until = null where company_id = $1`, [companyId]);
}
