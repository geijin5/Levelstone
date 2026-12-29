import "server-only";
import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * What a recipe costs to make: each line is a stock item (its unit and cost come from Stock) or
 * something of its own, like a cup and lid at 12¢ each. With the price it sells for, the card shows
 * the cost and margin. Staff never see these: the tables are closed to them.
 */

export type CostLine = { id: string; stock_item_id: string | null; name: string; qty: number; unit: string | null; unit_cost_cents: number | null; cost_cents: number | null; from: "stock" | "own" };
export type RecipeCost = { lines: CostLine[]; price_cents: number | null; cost_cents: number; complete: boolean; margin_pct: number | null; profit_cents: number | null };

/** "1/40", "0.25", "2" */
export function parseQty(v: string | number): number | null {
  const s = String(v).trim().replace(/,/g, "");
  const f = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  const n = f ? Number(f[1]) / Number(f[2]) : /^\d*\.?\d+$/.test(s) ? Number(s) : NaN;
  return Number.isFinite(n) && n > 0 && n < 100000 ? Math.round(n * 1e6) / 1e6 : null;
}
const cents = (v: string | number | null | undefined) => {
  if (v == null || String(v).trim() === "") return null;
  const s = String(v).replace(/[$,\s]/g, "");
  return /^\d*(\.\d{0,3})?$/.test(s) && s !== "." ? Math.round(Number(s) * 100000) / 1000 : NaN;
};

export const costInput = z.object({
  price: z.union([z.string(), z.number()]).nullable().optional(),
  lines: z.array(z.object({
    stockItemId: z.string().uuid().nullable().optional(),
    name: z.string().trim().max(100).optional(),
    qty: z.union([z.string(), z.number()]),
    unit: z.string().trim().max(30).optional(),
    unitCost: z.union([z.string(), z.number()]).nullable().optional(),
  })).max(40),
});

const summarise = (lines: CostLine[], price: number | null): RecipeCost => {
  const cost = lines.reduce((s, l) => s + (l.cost_cents ?? 0), 0);
  const complete = lines.length > 0 && lines.every((l) => l.cost_cents != null);
  const profit = price != null && complete ? price - cost : null;
  return { lines, price_cents: price, cost_cents: Math.round(cost * 10) / 10, complete, profit_cents: profit == null ? null : Math.round(profit), margin_pct: profit != null && price ? Math.round((profit / price) * 1000) / 10 : null };
};

const LINES = `select x.id, x.recipe_id, x.stock_item_id, coalesce(i.name, x.name) as name, x.qty::float8 as qty, coalesce(i.unit, x.unit) as unit,
                      (case when x.stock_item_id is not null then i.unit_cost_cents else x.unit_cost_cents end)::float8 as unit_cost_cents
                 from recipe_cost_lines x left join stock_items i on i.id = x.stock_item_id`;
type Row = { id: string; recipe_id: string; stock_item_id: string | null; name: string; qty: number; unit: string | null; unit_cost_cents: number | null };
const toLine = (r: Row): CostLine => ({
  id: r.id, stock_item_id: r.stock_item_id, name: r.name, qty: r.qty, unit: r.unit, unit_cost_cents: r.unit_cost_cents,
  cost_cents: r.unit_cost_cents == null ? null : Math.round(r.qty * r.unit_cost_cents * 10) / 10, from: r.stock_item_id ? "stock" : "own",
});

export async function recipeCost(db: Queryable, companyId: string, recipeId: string): Promise<RecipeCost> {
  const rows = (await db.query<Row>(`${LINES} where x.recipe_id = $1 and x.company_id = $2 order by x.position`, [recipeId, companyId])).rows;
  const p = (await db.query<{ price_cents: string | null }>(`select price_cents::text from recipe_prices where recipe_id = $1 and company_id = $2`, [recipeId, companyId])).rows[0];
  return summarise(rows.map(toLine), p?.price_cents == null ? null : Number(p.price_cents));
}

export async function saveRecipeCost(db: Pick<Db, "transaction">, companyId: string, recipeId: string, raw: z.input<typeof costInput>): Promise<void> {
  const v = costInput.parse(raw);
  const price = cents(v.price);
  if (Number.isNaN(price)) throw new UserError("Enter the price like 5.50", "price");
  const lines = v.lines.map((l, i) => {
    const qty = parseQty(l.qty);
    if (qty == null) throw new UserError(`Line ${i + 1}: enter how much, like 2 or 1/40`, `lines.${i}.qty`);
    if (l.stockItemId) return { stockItemId: l.stockItemId, name: "stock", qty, unit: null, unitCost: null };
    if (!l.name) throw new UserError(`Line ${i + 1}: say what it is`, `lines.${i}.name`);
    const c = cents(l.unitCost);
    if (Number.isNaN(c)) throw new UserError(`Line ${i + 1}: enter the cost like 0.12`, `lines.${i}.unitCost`);
    return { stockItemId: null, name: l.name, qty, unit: l.unit || null, unitCost: c };
  });
  await db.transaction(async (tx) => {
    if (!(await tx.query(`select 1 from recipes where id = $1 and company_id = $2`, [recipeId, companyId])).rows.length) throw new UserError("That card no longer exists");
    const ids = lines.flatMap((l) => (l.stockItemId ? [l.stockItemId] : []));
    if (ids.length && (await tx.query(`select id from stock_items where company_id = $1 and id = any($2::uuid[])`, [companyId, ids])).rows.length !== new Set(ids).size)
      throw new UserError("A stock item on this card no longer exists");
    await tx.query(`delete from recipe_cost_lines where recipe_id = $1 and company_id = $2`, [recipeId, companyId]);
    for (const [i, l] of lines.entries())
      await tx.query(`insert into recipe_cost_lines (company_id, recipe_id, stock_item_id, name, qty, unit, unit_cost_cents, position) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [companyId, recipeId, l.stockItemId, l.name, l.qty, l.unit, l.unitCost, i]);
    await tx.query(`insert into recipe_prices (recipe_id, company_id, price_cents) values ($1,$2,$3)
                    on conflict (recipe_id) do update set price_cents = $3, updated_at = now()`, [recipeId, companyId, price == null ? null : Math.round(price)]);
  });
}

export type CostSummary = RecipeCost & { id: string; name: string; category: string; size: string | null };
/** every card with costs or a price, worst margin first */
export async function recipeCosts(db: Queryable, companyId: string): Promise<CostSummary[]> {
  const recs = (await db.query<{ id: string; name: string; category: string; size: string | null; price_cents: string | null }>(
    `select r.id, r.name, r.category, r.size, p.price_cents::text from recipes r left join recipe_prices p on p.recipe_id = r.id
      where r.company_id = $1 and r.is_active order by lower(r.category), lower(r.name)`, [companyId])).rows;
  const rows = (await db.query<Row>(`${LINES} where x.company_id = $1 order by x.position`, [companyId])).rows;
  const by = new Map<string, CostLine[]>();
  for (const r of rows) by.set(r.recipe_id, [...(by.get(r.recipe_id) ?? []), toLine(r)]);
  return recs.map((r) => ({ id: r.id, name: r.name, category: r.category, size: r.size, ...summarise(by.get(r.id) ?? [], r.price_cents == null ? null : Number(r.price_cents)) }))
    .sort((a, b) => (a.margin_pct ?? 999) - (b.margin_pct ?? 999));
}

/** stock items to pick from, with their cost */
export async function costableStock(db: Queryable, companyId: string): Promise<{ id: string; name: string; unit: string; unit_cost_cents: number | null }[]> {
  return (await db.query<{ id: string; name: string; unit: string; unit_cost_cents: number | null }>(
    `select id, name, unit, unit_cost_cents::float8 as unit_cost_cents from stock_items where company_id = $1 and is_active order by lower(name)`, [companyId])).rows;
}

export { suggestPriceClient as suggestPrice } from "@/lib/recipe-price";

/** just the selling price on a card */
export async function setRecipePrice(db: Queryable, companyId: string, recipeId: string, priceCents: number): Promise<void> {
  if (!Number.isInteger(priceCents) || priceCents < 0 || priceCents > 100_000_00) throw new UserError("That price doesn’t look right");
  if (!(await db.query(`select 1 from recipes where id = $1 and company_id = $2`, [recipeId, companyId])).rows.length) throw new UserError("That card no longer exists");
  await db.query(`insert into recipe_prices (recipe_id, company_id, price_cents) values ($1,$2,$3)
                  on conflict (recipe_id) do update set price_cents = $3, updated_at = now()`, [recipeId, companyId, priceCents]);
}
