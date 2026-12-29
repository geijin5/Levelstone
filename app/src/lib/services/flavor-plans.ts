import "server-only";
import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * Which flavors run in which month, at which shop, and when to order what they need: two weeks
 * before the month starts, by default. A plan can name a Stock item, to show what's on hand.
 */

export const ORDER_LEAD_DAYS = 14;
export type PlanRow = {
  id: string; month: string; location_id: string | null; location: string | null; name: string; note: string | null;
  stock_item_id: string | null; stock_name: string | null; unit: string | null; on_hand: number | null; buy_from: string | null;
};

export const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
export const addMonths = (first: string, n: number) => { const d = new Date(`${first}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n, 1); return d.toISOString().slice(0, 10); };
export const orderBy = (first: string) => { const d = new Date(`${first}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ORDER_LEAD_DAYS); return d.toISOString().slice(0, 10); };

export async function plans(db: Queryable, companyId: string, from: string, to: string): Promise<PlanRow[]> {
  const r = await db.query<Omit<PlanRow, "on_hand"> & { on_hand: string | null }>(
    `select p.id, p.month::text, p.location_id, l.name as location, p.name, p.note, p.stock_item_id, i.name as stock_name, i.unit, i.buy_from,
            case when i.id is null then null else coalesce((select sum(m.qty) from stock_moves m where m.stock_item_id = i.id and (p.location_id is null or m.location_id = p.location_id)), 0)::text end as on_hand
       from flavor_plans p left join locations l on l.id = p.location_id left join stock_items i on i.id = p.stock_item_id
      where p.company_id = $1 and p.month between $2 and $3
      order by p.month, l.name nulls first, lower(p.name)`, [companyId, from, to]);
  return r.rows.map((x) => ({ ...x, on_hand: x.on_hand == null ? null : Number(x.on_hand) }));
}

/** names worth suggesting: flavors made here in Stock, and what customers voted for */
export async function planSuggestions(db: Queryable, companyId: string): Promise<{ name: string; stock_item_id: string | null; votes: number | null }[]> {
  const r = await db.query<{ name: string; stock_item_id: string | null; votes: number | null }>(
    `select name, id as stock_item_id, null::int as votes from stock_items where company_id = $1 and is_active and made_here
     union all
     select o.label, null, count(v.voter)::int from flavor_poll_options o join flavor_polls p on p.id = o.poll_id
       left join flavor_votes v on v.option_id = o.id
      where o.company_id = $1 and p.opened_at > now() - interval '1 year' group by o.label
     order by 3 desc nulls last, 1`, [companyId]);
  const seen = new Set<string>();
  return r.rows.filter((x) => { const k = x.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

export const planInput = z.object({
  month: z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/, "Choose a month").transform((m) => `${m.slice(0, 7)}-01`),
  name: z.string().trim().min(1, "Name the flavor").max(60),
  locationId: z.string().uuid().nullable().optional().or(z.literal("")).transform((v) => v || null),
  note: z.string().trim().max(200).optional().nullable().transform((v) => v || null),
});

export async function addPlan(db: Queryable, companyId: string, raw: z.input<typeof planInput>): Promise<string> {
  const v = planInput.parse(raw);
  if (v.locationId && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [v.locationId, companyId])).rows.length) throw new UserError("Choose a shop", "locationId");
  // the Stock item of the same name, if there is one, to show what's on hand
  const item = (await db.query<{ id: string }>(`select id from stock_items where company_id = $1 and lower(name) = lower($2) and is_active limit 1`, [companyId, v.name])).rows[0];
  const dup = (await db.query(`select 1 from flavor_plans where company_id = $1 and month = $2 and lower(name) = lower($3) and location_id is not distinct from $4`, [companyId, v.month, v.name, v.locationId])).rows.length;
  if (dup) throw new UserError(`${v.name} is already planned for that month`, "name");
  return (await db.query<{ id: string }>(
    `insert into flavor_plans (company_id, month, location_id, name, stock_item_id, note) values ($1,$2,$3,$4,$5,$6) returning id`,
    [companyId, v.month, v.locationId, v.name, item?.id ?? null, v.note])).rows[0].id;
}
export async function removePlan(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`delete from flavor_plans where id = $1 and company_id = $2`, [id, companyId]);
}
/** last year's plan for a month, copied into this year's */
export async function copyLastYear(db: Queryable, companyId: string, month: string): Promise<number> {
  const m = monthStart(month), last = addMonths(m, -12);
  return (await db.query(
    `insert into flavor_plans (company_id, month, location_id, name, stock_item_id, note)
     select company_id, $2::date, location_id, name, stock_item_id, note from flavor_plans p
      where company_id = $1 and month = $3
        and not exists (select 1 from flavor_plans q where q.company_id = p.company_id and q.month = $2::date and lower(q.name) = lower(p.name) and q.location_id is not distinct from p.location_id)
     returning id`, [companyId, m, last])).rows.length;
}
