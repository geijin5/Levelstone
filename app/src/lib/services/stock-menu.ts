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
export type MenuSettings = { token: string | null; enabled: boolean; location_id: string | null; items: MenuItem[] };

const token = () => randomBytes(24).toString("base64url");

/** in stock when there's any left at the shop the menu shows (or across all of them) */
async function items(db: Queryable, companyId: string, locationId: string | null, onlyMenu: boolean): Promise<MenuItem[]> {
  const r = await db.query<Omit<MenuItem, "on_hand" | "available"> & { on_hand: string }>(
    `select i.id, i.name, i.unit, i.on_menu, i.menu_name, i.menu_group,
            coalesce((select sum(m.qty) from stock_moves m where m.stock_item_id = i.id and ($2::uuid is null or m.location_id = $2::uuid)), 0)::text as on_hand
       from stock_items i where i.company_id = $1 and i.is_active and ($3 = false or i.on_menu)
      order by lower(coalesce(i.menu_group, '')), lower(coalesce(i.menu_name, i.name))`, [companyId, locationId, onlyMenu]);
  return r.rows.map((x) => ({ ...x, on_hand: Number(x.on_hand), available: Number(x.on_hand) > 0 }));
}

export async function menuSettings(db: Queryable, companyId: string): Promise<MenuSettings> {
  const m = (await db.query<{ token: string; enabled: boolean; location_id: string | null }>(`select token, enabled, location_id from stock_menus where company_id = $1`, [companyId])).rows[0];
  return { token: m?.token ?? null, enabled: m?.enabled ?? false, location_id: m?.location_id ?? null, items: await items(db, companyId, m?.location_id ?? null, false) };
}

export const menuInput = z.object({ enabled: z.boolean(), locationId: z.string().uuid().nullable().default(null) });

/** turns the feed on or off and picks its shop; the first time makes its link */
export async function saveMenu(db: Queryable, companyId: string, raw: z.input<typeof menuInput>): Promise<string> {
  const s = menuInput.parse(raw);
  if (s.locationId && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [s.locationId, companyId])).rows.length) throw new UserError("Choose a shop");
  const r = await db.query<{ token: string }>(
    `insert into stock_menus (company_id, token, enabled, location_id) values ($1,$2,$3,$4)
     on conflict (company_id) do update set enabled = excluded.enabled, location_id = excluded.location_id returning token`,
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

export type PublicMenu = { updated: string; groups: { name: string; items: { name: string; available: boolean }[] }[] };

/** what the website sees, by the link's token; null when it's wrong or turned off. Server only */
export async function publicMenu(base: BaseDb, tok: string): Promise<PublicMenu | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(tok)) return null;
  const m = (await base.query<{ company_id: string; location_id: string | null }>(`select company_id, location_id from stock_menus where token = $1 and enabled`, [tok])).rows[0];
  if (!m) return null;
  const groups = new Map<string, { name: string; available: boolean }[]>();
  for (const i of await items(base, m.company_id, m.location_id, true)) {
    const g = i.menu_group ?? "";
    groups.set(g, [...(groups.get(g) ?? []), { name: i.menu_name ?? i.name, available: i.available }]);
  }
  return { updated: new Date().toISOString(), groups: [...groups].map(([name, list]) => ({ name, items: list })) };
}
