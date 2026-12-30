import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { menuItems } from "./stock-menu";
import { UserError } from "./lists";

/**
 * TV menu boards: a full-screen menu for a TV in a shop, at its own link. It shows the items on the
 * website menu, in the same sections, and only what that shop has in stock (or sold-out ones crossed
 * out), with the flavor of the week. The TV checks for changes every 30 seconds.
 */

export type Board = { id: string; name: string; location_id: string | null; location: string | null; token: string; enabled: boolean; sold_out: "hide" | "cross" };
const token = () => randomBytes(24).toString("base64url");

export async function listBoards(db: Queryable, companyId: string): Promise<Board[]> {
  return (await db.query<Board>(
    `select b.id, b.name, b.location_id, l.name as location, b.token, b.enabled, b.sold_out
       from menu_boards b left join locations l on l.id = b.location_id where b.company_id = $1 order by b.created_at`, [companyId])).rows;
}

export const boardInput = z.object({
  name: z.string().trim().min(1, "Name the board, like Walnut St TV").max(60),
  locationId: z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable()).default(null),
  soldOut: z.enum(["hide", "cross"]).default("hide"),
  enabled: z.boolean().default(true),
});

async function checkShop(db: Queryable, companyId: string, locationId: string | null) {
  if (locationId && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [locationId, companyId])).rows.length) throw new UserError("Choose a shop", "locationId");
}

export async function addBoard(db: Queryable, companyId: string, raw: z.input<typeof boardInput>): Promise<string> {
  const v = boardInput.parse(raw);
  await checkShop(db, companyId, v.locationId);
  if ((await db.query<{ n: number }>(`select count(*)::int as n from menu_boards where company_id = $1`, [companyId])).rows[0].n >= 20) throw new UserError("That’s 20 boards: remove one first");
  return (await db.query<{ id: string }>(`insert into menu_boards (company_id, location_id, name, token, sold_out, enabled) values ($1,$2,$3,$4,$5,$6) returning id`,
    [companyId, v.locationId, v.name, token(), v.soldOut, v.enabled])).rows[0].id;
}
export async function updateBoard(db: Queryable, companyId: string, id: string, raw: z.input<typeof boardInput>): Promise<void> {
  const v = boardInput.parse(raw);
  await checkShop(db, companyId, v.locationId);
  const r = await db.query(`update menu_boards set name = $3, location_id = $4, sold_out = $5, enabled = $6 where id = $1 and company_id = $2 returning id`, [id, companyId, v.name, v.locationId, v.soldOut, v.enabled]);
  if (!r.rows.length) throw new UserError("That board is gone");
}
export async function newBoardLink(db: Queryable, companyId: string, id: string): Promise<void> {
  const r = await db.query(`update menu_boards set token = $3 where id = $1 and company_id = $2 returning id`, [id, companyId, token()]);
  if (!r.rows.length) throw new UserError("That board is gone");
}
export async function removeBoard(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`delete from menu_boards where id = $1 and company_id = $2`, [id, companyId]);
}

export type PublicBoard = {
  business: string; shop: string | null; sold_out: "hide" | "cross"; updated: string;
  groups: { name: string; items: { name: string; available: boolean }[] }[];
  feature: { name: string; note: string | null } | null;
};

/** what the TV shows, by its link; null when the link is wrong or the board is off. Server only */
export async function publicBoard(base: BaseDb, tok: string): Promise<PublicBoard | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(tok)) return null;
  const b = (await base.query<{ company_id: string; location_id: string | null; shop: string | null; business: string; sold_out: "hide" | "cross"; feature_name: string | null; feature_note: string | null; feature_until: string | null; today: string }>(
    `select b.company_id, b.location_id, l.name as shop, c.name as business, b.sold_out, s.feature_name, s.feature_note, s.feature_until::text,
            (now() at time zone c.timezone)::date::text as today
       from menu_boards b join companies c on c.id = b.company_id left join locations l on l.id = b.location_id
       left join stock_menus s on s.company_id = b.company_id
      where b.token = $1 and b.enabled`, [tok])).rows[0];
  if (!b) return null;
  const groups = new Map<string, { name: string; available: boolean }[]>();
  for (const i of await menuItems(base, b.company_id, b.location_id, true)) {
    if (!i.available && b.sold_out === "hide") continue;
    const g = i.menu_group ?? "";
    groups.set(g, [...(groups.get(g) ?? []), { name: i.menu_name ?? i.name, available: i.available }]);
  }
  const feature = b.feature_name && b.feature_until && b.feature_until >= b.today ? { name: b.feature_name, note: b.feature_note } : null;
  return { business: b.business, shop: b.shop, sold_out: b.sold_out, updated: new Date().toISOString(), groups: [...groups].map(([name, items]) => ({ name, items })), feature };
}
