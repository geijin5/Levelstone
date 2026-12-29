import "server-only";
import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { parseMoney } from "@/components/ui/format";
import { UserError } from "./lists";

/**
 * Break-even and the off-season: what each shop costs to keep open whether it sells or not (rent,
 * wages, insurance: fixed costs), the share of each sale that goes on stock, cups and card fees (the
 * variable share), and when each shop is open. Sales come from the books' income, by location.
 */

export type FixedCost = { id: string; location_id: string | null; location: string | null; name: string; monthly_cents: number; months: number[] };
export type Season = { location_id: string; name: string; open_months: number[]; days_a_week: number };
export type MoneyPlan = { variable_pct: number | null; suggested_pct: number | null; set_aside_cents: number; alert_behind_cents: number | null; costs: FixedCost[]; shops: Season[] };

const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const addDays = (s: string, n: number) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export async function moneyPlan(db: Queryable, companyId: string, today: string): Promise<MoneyPlan> {
  const [settings, costs, shops, mix] = await Promise.all([
    db.query<{ variable_pct: string | null; set_aside_cents: string; alert_behind_cents: string | null }>(`select variable_pct::text, set_aside_cents::text, alert_behind_cents::text from money_plans where company_id = $1`, [companyId]),
    db.query<FixedCost & { monthly_cents: string }>(
      `select f.id, f.location_id, l.name as location, f.name, f.monthly_cents::text, f.months from fixed_costs f left join locations l on l.id = f.location_id
        where f.company_id = $1 order by l.name nulls first, lower(f.name)`, [companyId]),
    db.query<Season>(
      `select l.id as location_id, l.name, coalesce(s.open_months, '{1,2,3,4,5,6,7,8,9,10,11,12}') as open_months, coalesce(s.days_a_week, 7)::int as days_a_week
         from locations l left join shop_seasons s on s.location_id = l.id where l.company_id = $1 and l.is_active order by l.name`, [companyId]),
    // the last year's cost of goods against its income, as a starting point for the variable share
    db.query<{ income: string | null; cogs: string | null }>(
      `select sum(case when a.account_type = 'income' then e.credit_cents - e.debit_cents end)::text as income,
              sum(case when a.account_type = 'cost_of_goods_sold' then e.debit_cents - e.credit_cents end)::text as cogs
         from ledger_entries e join accounts a on a.id = e.account_id
        where e.company_id = $1 and e.txn_date > $2::date - interval '1 year' and e.txn_date <= $2::date and a.account_type in ('income','cost_of_goods_sold')`, [companyId, today]),
  ]);
  const income = Number(mix.rows[0]?.income ?? 0), cogs = Number(mix.rows[0]?.cogs ?? 0);
  const s = settings.rows[0];
  return {
    variable_pct: s?.variable_pct != null ? Number(s.variable_pct) : null,
    suggested_pct: income > 0 && cogs > 0 ? Math.round((cogs / income) * 1000) / 10 : null,
    set_aside_cents: Number(s?.set_aside_cents ?? 0), alert_behind_cents: s?.alert_behind_cents == null ? null : Number(s.alert_behind_cents),
    costs: costs.rows.map((c) => ({ ...c, monthly_cents: Number(c.monthly_cents), months: c.months.map(Number) })),
    shops: shops.rows.map((x) => ({ ...x, open_months: x.open_months.map(Number), days_a_week: Number(x.days_a_week) })),
  };
}

const months = z.array(z.coerce.number().int().min(1).max(12)).min(1, "Choose at least one month").transform((l) => [...new Set(l)].sort((a, b) => a - b));
export const fixedCostInput = z.object({
  name: z.string().trim().min(1, "Name it").max(60),
  monthly: z.union([z.string(), z.number()]).transform((v, ctx) => {
    const c = typeof v === "number" ? Math.round(v * 100) : parseMoney(v);
    if (c == null || c < 0) { ctx.addIssue({ code: "custom", message: "Give a monthly amount" }); return z.NEVER; }
    return c;
  }),
  locationId: z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable().optional()).transform((v) => v ?? null),
  months: months.default(ALL),
});
export async function saveFixedCost(db: Queryable, companyId: string, id: string | null, raw: z.input<typeof fixedCostInput>): Promise<string> {
  const v = fixedCostInput.parse(raw);
  if (v.locationId && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [v.locationId, companyId])).rows.length) throw new UserError("Choose a shop", "locationId");
  if (id) {
    const r = await db.query<{ id: string }>(`update fixed_costs set name=$3, monthly_cents=$4, location_id=$5, months=$6 where id=$1 and company_id=$2 returning id`, [id, companyId, v.name, v.monthly, v.locationId, v.months]);
    if (!r.rows.length) throw new UserError("That cost is no longer there");
    return id;
  }
  return (await db.query<{ id: string }>(`insert into fixed_costs (company_id, name, monthly_cents, location_id, months) values ($1,$2,$3,$4,$5) returning id`,
    [companyId, v.name, v.monthly, v.locationId, v.months])).rows[0].id;
}
export async function removeFixedCost(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`delete from fixed_costs where id = $1 and company_id = $2`, [id, companyId]);
}
export const seasonInput = z.object({ openMonths: z.array(z.coerce.number().int().min(1).max(12)).transform((l) => [...new Set(l)].sort((a, b) => a - b)), daysAWeek: z.coerce.number().int().min(1).max(7) });
export async function saveSeason(db: Queryable, companyId: string, locationId: string, raw: z.input<typeof seasonInput>): Promise<void> {
  const v = seasonInput.parse(raw);
  if (!(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [locationId, companyId])).rows.length) throw new UserError("That shop is no longer there");
  await db.query(`insert into shop_seasons (location_id, company_id, open_months, days_a_week) values ($1,$2,$3,$4)
                  on conflict (location_id) do update set open_months = $3, days_a_week = $4`, [locationId, companyId, v.openMonths, v.daysAWeek]);
}
export const planSettingsInput = z.object({
  variablePct: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number({ message: "Give a percentage" }).min(0).max(95, "95% at most").nullable()),
  setAside: z.union([z.string(), z.number()]).optional().transform((v) => (v == null || v === "" ? 0 : typeof v === "number" ? Math.round(v * 100) : parseMoney(v) ?? 0)),
  /** alert when a shop is this many dollars behind for the month; empty: no alert */
  alertBehind: z.union([z.string(), z.number()]).nullable().optional().transform((v) => (v == null || v === "" ? null : typeof v === "number" ? Math.round(v * 100) : parseMoney(v) ?? null))
    .refine((v) => v == null || v > 0, "Enter an amount above 0, or leave it empty"),
});
export async function savePlanSettings(db: Queryable, companyId: string, raw: z.input<typeof planSettingsInput>): Promise<void> {
  const v = planSettingsInput.parse(raw);
  await db.query(`insert into money_plans (company_id, variable_pct, set_aside_cents, alert_behind_cents) values ($1,$2,$3,$4)
                  on conflict (company_id) do update set variable_pct = $2, set_aside_cents = $3, alert_behind_cents = $4`, [companyId, v.variablePct, Math.max(0, v.setAside), v.alertBehind ?? null]);
}

// ── the numbers ─────────────────────────────────────────────────────────────────────────────

/** the share of each sale that goes on stock, cups and card fees: the owner's figure, or the books' */
const share = (p: MoneyPlan) => Math.min(0.95, Math.max(0, (p.variable_pct ?? p.suggested_pct ?? 0) / 100));
const openDays = (s: Season | null, y: number, m: number) => (s && !s.open_months.includes(m) ? 0 : Math.round(daysIn(y, m) * ((s?.days_a_week ?? 7) / 7)));

/** each shop's fixed costs in a month: its own, plus an even share of the shared ones among the shops open that month */
function fixedFor(p: MoneyPlan, locationId: string | null, y: number, m: number): number {
  const own = p.costs.filter((c) => c.location_id === locationId && locationId !== null && c.months.includes(m)).reduce((s, c) => s + c.monthly_cents, 0);
  const shared = p.costs.filter((c) => c.location_id === null && c.months.includes(m)).reduce((s, c) => s + c.monthly_cents, 0);
  if (locationId === null) return p.costs.filter((c) => c.months.includes(m)).reduce((s, c) => s + c.monthly_cents, 0);
  const open = p.shops.filter((s) => openDays(s, y, m) > 0);
  const among = open.length ? open : p.shops;
  return own + (among.some((s) => s.location_id === locationId) ? Math.round(shared / among.length) : 0);
}

export type BreakEvenShop = {
  location_id: string | null; name: string; open_days: number; fixed_cents: number; daily_cents: number | null; month_needed_cents: number;
  mtd_sales_cents: number; mtd_needed_cents: number; yesterday_cents: number; today_cents: number; days_above: number; days_with_sales: number;
};
export type BreakEven = { pct: number; pct_from: "yours" | "books" | "none"; month: string; shops: BreakEvenShop[]; has_costs: boolean };

export async function breakEven(db: Queryable, companyId: string, today: string): Promise<BreakEven> {
  const p = await moneyPlan(db, companyId, today);
  const v = share(p), y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), first = `${today.slice(0, 7)}-01`;
  const from = addDays(today, -30) < first ? addDays(today, -30) : first;
  const sales = (await db.query<{ location_id: string | null; d: string; cents: string }>(
    `select t.location_id, e.txn_date::text as d, sum(e.credit_cents - e.debit_cents)::text as cents
       from ledger_entries e join accounts a on a.id = e.account_id and a.account_type = 'income' join transactions t on t.id = e.transaction_id
      where e.company_id = $1 and e.txn_date between $2::date and $3::date group by 1, 2`, [companyId, from, today])).rows.map((r) => ({ ...r, cents: Number(r.cents) }));
  const units: { location_id: string | null; name: string; season: Season | null }[] = p.shops.length ? p.shops.map((s) => ({ location_id: s.location_id, name: s.name, season: s })) : [{ location_id: null, name: "The business", season: null }];
  const dayOfMonth = Number(today.slice(8, 10)), dim = daysIn(y, m);
  const shops = units.map((u) => {
    const mine = sales.filter((s) => !p.shops.length || s.location_id === u.location_id);
    const byDay = new Map<string, number>();
    for (const s of mine) byDay.set(s.d, (byDay.get(s.d) ?? 0) + s.cents);
    const od = openDays(u.season, y, m), fixed = fixedFor(p, u.location_id, y, m);
    const monthNeeded = Math.round(fixed / (1 - v));
    const daily = od > 0 ? Math.round(monthNeeded / od) : null;
    const last30 = [...byDay].filter(([d]) => d > addDays(today, -30) && d < today);
    return {
      location_id: u.location_id, name: u.name, open_days: od, fixed_cents: fixed, daily_cents: daily, month_needed_cents: monthNeeded,
      mtd_sales_cents: [...byDay].filter(([d]) => d >= first).reduce((s, [, c]) => s + c, 0),
      mtd_needed_cents: Math.round(monthNeeded * (dayOfMonth / dim)),
      yesterday_cents: byDay.get(addDays(today, -1)) ?? 0, today_cents: byDay.get(today) ?? 0,
      days_above: daily == null ? 0 : last30.filter(([, c]) => c >= daily).length, days_with_sales: last30.filter(([, c]) => c > 0).length,
    };
  });
  return { pct: v, pct_from: p.variable_pct != null ? "yours" : p.suggested_pct != null ? "books" : "none", month: first, shops, has_costs: p.costs.length > 0 };
}

export type OffSeasonMonth = { month: number; year: number; sales_cents: number; from: "this year" | "last year" | "none"; variable_cents: number; fixed_cents: number; left_cents: number };
export type OffSeason = { pct: number; months: OffSeasonMonth[]; shortfall_cents: number; good_months: number; per_good_month_cents: number; set_aside_cents: number; still_to_save_cents: number; has_costs: boolean };

/** the next twelve months, each expected to sell what it sold last time, less its costs */
export async function offSeason(db: Queryable, companyId: string, today: string): Promise<OffSeason> {
  const p = await moneyPlan(db, companyId, today);
  const v = share(p), y = Number(today.slice(0, 4)), cur = Number(today.slice(5, 7));
  const rows = (await db.query<{ yr: number; mo: number; cents: string }>(
    `select extract(year from e.txn_date)::int as yr, extract(month from e.txn_date)::int as mo, sum(e.credit_cents - e.debit_cents)::text as cents
       from ledger_entries e join accounts a on a.id = e.account_id and a.account_type = 'income'
      where e.company_id = $1 and e.txn_date between make_date($2::int - 1, 1, 1) and $3::date group by 1, 2`, [companyId, y, today])).rows;
  const got = (yr: number, mo: number) => rows.find((r) => r.yr === yr && r.mo === mo);
  const months: OffSeasonMonth[] = Array.from({ length: 12 }, (_, i) => {
    const mo = ((cur - 1 + i) % 12) + 1, year = cur + i > 12 ? y + 1 : y;
    // the latest whole month there is: last year's, for this month and the ones still to come
    const last = got(year - 1, mo);
    const sales = Number(last?.cents ?? 0);
    const allFixed = fixedFor(p, null, year, mo);   // every cost paid that month, whichever shop it's for
    const variable = Math.round(sales * v);
    return { month: mo, year, sales_cents: sales, from: last ? "last year" : "none", variable_cents: variable, fixed_cents: allFixed, left_cents: sales - variable - allFixed };
  });
  const shortfall = months.filter((m) => m.left_cents < 0).reduce((s, m) => s - m.left_cents, 0);
  const good = months.filter((m) => m.left_cents > 0);
  const still = Math.max(0, shortfall - p.set_aside_cents);
  return {
    pct: v, months, shortfall_cents: shortfall, good_months: good.length, per_good_month_cents: good.length ? Math.ceil(still / good.length) : still,
    set_aside_cents: p.set_aside_cents, still_to_save_cents: still, has_costs: p.costs.length > 0,
  };
}
