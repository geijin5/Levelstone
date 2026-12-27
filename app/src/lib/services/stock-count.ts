import "server-only";
import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { UserError } from "./lists";
import { applyMove, onHandAt } from "./stock";

/**
 * The weekly count: walk a shop item by item, type (or scan) what's there, and see it against what
 * Stock expected from scans, counts and Square sales. Each answer sets the count straight away, the
 * same as a count on the item's page; the summary shows what went missing and roughly what it cost.
 */

export type CountRow = { id: string; location_id: string | null; location: string | null; started_at: string; started_by: string | null; finished_at: string | null; finished_by: string | null };
const COUNT_SQL = `select c.id, c.location_id, l.name as location, c.started_at::text, c.finished_at::text,
       (select email from company_member_list(c.company_id) m where m.user_id = c.started_by) as started_by,
       (select email from company_member_list(c.company_id) m where m.user_id = c.finished_by) as finished_by
  from stock_counts c left join locations l on l.id = c.location_id`;

/** the shop's count under way, or a new one */
export async function startCount(db: Queryable, companyId: string, userId: string, locationId: string | null): Promise<string> {
  if (locationId && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [locationId, companyId])).rows.length) throw new UserError("Choose a shop");
  const open = (await db.query<{ id: string }>(
    `select id from stock_counts where company_id = $1 and location_id is not distinct from $2 and finished_at is null and started_at > now() - interval '3 days' order by started_at desc limit 1`,
    [companyId, locationId])).rows[0];
  if (open) return open.id;
  return (await db.query<{ id: string }>(`insert into stock_counts (company_id, location_id, started_by) values ($1,$2,$3) returning id`, [companyId, locationId, userId])).rows[0].id;
}

export type SheetLine = { item_id: string; name: string; unit: string; unit_cost_cents: number | null; expected_now: number; expected: number | null; counted: number | null; done: boolean; counted_by: string | null };
export type Sheet = { count: CountRow; lines: SheetLine[] };

/** every active item, with what Stock expects at the shop now and what's been counted */
export async function countSheet(db: Queryable, companyId: string, countId: string): Promise<Sheet | null> {
  const count = (await db.query<CountRow>(`${COUNT_SQL} where c.id = $1 and c.company_id = $2`, [countId, companyId])).rows[0];
  if (!count) return null;
  const rows = (await db.query<{ item_id: string; name: string; unit: string; unit_cost_cents: string | null; expected: string | null; counted: string | null; done: boolean; counted_by: string | null }>(
    `select i.id as item_id, i.name, i.unit, i.unit_cost_cents::text, k.expected::text, k.counted::text, (k.stock_item_id is not null) as done,
            (select email from company_member_list(i.company_id) m where m.user_id = k.counted_by) as counted_by
       from stock_items i left join stock_count_lines k on k.stock_item_id = i.id and k.count_id = $2
      where i.company_id = $1 and (i.is_active or k.stock_item_id is not null) order by lower(i.name)`, [companyId, countId])).rows;
  const now = await onHandAt(db, companyId, rows.map((r) => r.item_id), count.location_id);
  return {
    count,
    lines: rows.map((r) => ({
      ...r, unit_cost_cents: r.unit_cost_cents == null ? null : Number(r.unit_cost_cents),
      expected_now: now.get(r.item_id) ?? 0, expected: r.expected == null ? null : Number(r.expected), counted: r.counted == null ? null : Number(r.counted),
    })),
  };
}

export const lineInput = z.object({
  countId: z.string().uuid(),
  itemId: z.string().uuid(),
  /** null: skip it this time */
  counted: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.coerce.number({ message: "Enter how many are there" }).min(0, "Enter zero or more").max(1e9).nullable()),
});

/** records what's there. Counting an item again replaces its earlier answer in this count */
export async function setCountLine(db: Pick<Db, "transaction">, companyId: string, userId: string, raw: z.input<typeof lineInput>): Promise<{ expected: number; counted: number | null; diff: number }> {
  const v = lineInput.parse(raw);
  return db.transaction(async (tx) => {
    const c = (await tx.query<{ location_id: string | null; finished_at: string | null }>(`select location_id, finished_at::text from stock_counts where id = $1 and company_id = $2`, [v.countId, companyId])).rows[0];
    if (!c) throw new UserError("That count no longer exists");
    if (c.finished_at) throw new UserError("That count is finished. Start a new one to count again.");
    if (!(await tx.query(`select 1 from stock_items where id = $1 and company_id = $2`, [v.itemId, companyId])).rows.length) throw new UserError("That item isn’t there any more");
    // an earlier answer in this count: take its change back first
    const prev = (await tx.query<{ move_id: string | null }>(`select move_id from stock_count_lines where count_id = $1 and stock_item_id = $2`, [v.countId, v.itemId])).rows[0];
    if (prev?.move_id) await tx.query(`delete from stock_moves where id = $1 and company_id = $2`, [prev.move_id, companyId]);
    const expected = (await onHandAt(tx, companyId, [v.itemId], c.location_id)).get(v.itemId) ?? 0;
    const moved = v.counted == null ? { id: null } : await applyMove(tx, companyId, { itemId: v.itemId, kind: "count", qty: v.counted, locationId: c.location_id, source: "manual", note: "Stock count" });
    await tx.query(
      `insert into stock_count_lines (count_id, stock_item_id, company_id, expected, counted, move_id, counted_by) values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (count_id, stock_item_id) do update set expected = $4, counted = $5, move_id = $6, counted_by = $7, counted_at = now()`,
      [v.countId, v.itemId, companyId, expected, v.counted, moved.id, userId]);
    return { expected, counted: v.counted, diff: v.counted == null ? 0 : Math.round((v.counted - expected) * 1000) / 1000 };
  });
}

export async function finishCount(db: Queryable, companyId: string, userId: string, countId: string): Promise<void> {
  const r = await db.query(`update stock_counts set finished_at = now(), finished_by = $3 where id = $1 and company_id = $2 and finished_at is null returning id`, [countId, companyId, userId]);
  if (!r.rows.length) throw new UserError("That count is already finished");
}

export type Summary = {
  counted: number; skipped: number; not_reached: number;
  short: { name: string; unit: string; diff: number; cents: number | null }[];
  over: { name: string; unit: string; diff: number; cents: number | null }[];
  short_cents: number; over_cents: number; unpriced: number;
};
/** what was missing or extra against what Stock expected, and roughly what it cost */
export function summarise(s: Sheet): Summary {
  const done = s.lines.filter((l) => l.done);
  const diffs = done.filter((l) => l.counted != null && l.expected != null).map((l) => {
    const diff = Math.round((l.counted! - l.expected!) * 1000) / 1000;
    return { name: l.name, unit: l.unit, diff, cents: l.unit_cost_cents == null ? null : Math.round(diff * l.unit_cost_cents) };
  });
  const short = diffs.filter((d) => d.diff < 0).sort((a, b) => (a.cents ?? 0) - (b.cents ?? 0) || a.diff - b.diff);
  const over = diffs.filter((d) => d.diff > 0).sort((a, b) => (b.cents ?? 0) - (a.cents ?? 0) || b.diff - a.diff);
  return {
    counted: done.filter((l) => l.counted != null).length, skipped: done.filter((l) => l.counted == null).length, not_reached: s.lines.length - done.length,
    short, over,
    short_cents: -short.reduce((x, d) => x + (d.cents ?? 0), 0), over_cents: over.reduce((x, d) => x + (d.cents ?? 0), 0),
    unpriced: [...short, ...over].filter((d) => d.cents == null).length,
  };
}

export type PastCount = CountRow & { counted: number; short: number; short_cents: number };
export async function pastCounts(db: Queryable, companyId: string, limit = 20): Promise<PastCount[]> {
  return (await db.query<CountRow & { counted: number; short: number; short_cents: string }>(
    `select q.*,
            (select count(*)::int from stock_count_lines k where k.count_id = q.id and k.counted is not null) as counted,
            (select count(*)::int from stock_count_lines k where k.count_id = q.id and k.counted < k.expected) as short,
            coalesce((select round(sum((k.expected - k.counted) * i.unit_cost_cents)) from stock_count_lines k join stock_items i on i.id = k.stock_item_id
                       where k.count_id = q.id and k.counted < k.expected and i.unit_cost_cents is not null), 0)::text as short_cents
       from (${COUNT_SQL} where c.company_id = $1) q order by q.started_at desc limit $2`, [companyId, limit])).rows
    .map((r) => ({ ...r, short_cents: Number(r.short_cents) }));
}
