import type { Queryable } from "@/lib/db/core";

/**
 * Reports from what sells: best sellers and busy times from Square's item sales (square_sales,
 * read by the Square stock sync), profit per item from Square's prices and what each item uses
 * up (stock links × unit costs), and this year against last from the books' income.
 */

const n = (v: string | number | null) => (v == null ? null : Number(v));

/** what one of each Square item or add-on costs in stock, when every stock item it uses has a cost */
const COST_SQL = `
  select l.connection_id, l.object_id,
         sum(l.per_sale * i.unit_cost_cents) as cost_cents,
         bool_and(i.unit_cost_cents is not null) as complete,
         json_agg(json_build_object('name', i.name, 'unit', i.unit, 'per_sale', l.per_sale::text, 'unit_cost_cents', i.unit_cost_cents::text) order by lower(i.name)) as uses
    from stock_square_links l join stock_items i on i.id = l.stock_item_id
   where l.company_id = $1 group by l.connection_id, l.object_id`;

export type ItemProfit = {
  connection_id: string; object_id: string; kind: "variation" | "modifier"; name: string; option_name: string | null;
  price_cents: number | null; cost_cents: number | null; complete: boolean;
  uses: { name: string; unit: string; per_sale: number; unit_cost_cents: number | null }[];
  profit_cents: number | null; margin: number | null;
};

/** each Square item's price, what it uses up and what that costs, and what's left */
export async function itemProfits(db: Queryable, companyId: string): Promise<ItemProfit[]> {
  const r = await db.query<{ connection_id: string; object_id: string; kind: "variation" | "modifier"; name: string; option_name: string | null; price_cents: string | null; cost_cents: string | null; complete: boolean | null; uses: { name: string; unit: string; per_sale: string; unit_cost_cents: string | null }[] | null }>(
    `with c as (${COST_SQL})
     select k.connection_id, k.object_id, k.kind, k.name, k.option_name, k.price_cents::text, c.cost_cents::text, c.complete, c.uses
       from stock_square_catalog k join bank_connections b on b.id = k.connection_id and b.status <> 'disconnected'
       left join c on c.connection_id = k.connection_id and c.object_id = k.object_id
      where k.company_id = $1 order by k.kind desc, lower(k.name), lower(coalesce(k.option_name, ''))`, [companyId]);
  return r.rows.map((x) => {
    const price = n(x.price_cents), cost = x.complete ? Math.round(Number(x.cost_cents)) : null;
    const profit = price != null && cost != null ? price - cost : null;
    return {
      ...x, price_cents: price, cost_cents: cost, complete: !!x.complete,
      uses: (x.uses ?? []).map((u) => ({ ...u, per_sale: Number(u.per_sale), unit_cost_cents: n(u.unit_cost_cents) })),
      profit_cents: profit, margin: profit != null && price ? profit / price : null,
    };
  });
}

export type SellerRow = { kind: "item" | "addon"; name: string; option_name: string | null; qty: number; gross_cents: number; cost_cents: number | null; profit_cents: number | null };
export type BestSellers = {
  items: SellerRow[];
  /** sales by day of the week (0 = Monday) and hour, in the company's time zone */
  grid: { dow: number; hour: number; gross_cents: number; orders: number }[];
  shops: { location_id: string | null; name: string | null; gross_cents: number; orders: number }[];
  total: { gross_cents: number; orders: number; days: number };
  /** the first sale kept, so the report can say how far back it goes */
  since: string | null;
};

/** best sellers and busy times between two dates (inclusive) in the company's time zone */
export async function bestSellers(db: Queryable, companyId: string, opts: { from: string; to: string; tz: string; locationId?: string | null }): Promise<BestSellers> {
  const where = `s.company_id = $1 and s.closed_at >= ($2::date)::timestamp at time zone $4 and s.closed_at < ($3::date + 1)::timestamp at time zone $4
                 and ($5::uuid is null or s.location_id = $5::uuid)`;
  const args = [companyId, opts.from, opts.to, opts.tz, opts.locationId ?? null];
  const [items, grid, shops, since] = await Promise.all([
    db.query<{ kind: "item" | "addon"; name: string; option_name: string | null; qty: string; gross_cents: string; cost_cents: string | null }>(
      `with c as (${COST_SQL})
       select s.kind, s.name, s.option_name, sum(s.qty)::text as qty, sum(s.gross_cents)::text as gross_cents,
              case when bool_and(c.complete) then sum(s.qty * c.cost_cents)::text end as cost_cents
         from square_sales s left join c on c.connection_id = s.connection_id and c.object_id = s.object_id
        where ${where} group by s.kind, s.name, s.option_name having sum(s.qty) <> 0 or sum(s.gross_cents) <> 0
        order by sum(s.gross_cents) desc, sum(s.qty) desc limit 200`, args),
    db.query<{ dow: number; hour: number; gross_cents: string; orders: number }>(
      `select (extract(isodow from s.closed_at at time zone $4)::int - 1) as dow, extract(hour from s.closed_at at time zone $4)::int as hour,
              sum(s.gross_cents)::text as gross_cents, count(distinct s.order_id)::int as orders
         from square_sales s where ${where} group by 1, 2`, args),
    db.query<{ location_id: string | null; name: string | null; gross_cents: string; orders: number }>(
      `select s.location_id, l.name, sum(s.gross_cents)::text as gross_cents, count(distinct s.order_id)::int as orders
         from square_sales s left join locations l on l.id = s.location_id where ${where} group by s.location_id, l.name order by sum(s.gross_cents) desc`, args),
    db.query<{ since: string | null }>(`select to_char(min(closed_at) at time zone $2, 'YYYY-MM-DD') as since from square_sales where company_id = $1`, [companyId, opts.tz]),
  ]);
  const rows = items.rows.map((x) => {
    const gross = Number(x.gross_cents), cost = x.cost_cents == null ? null : Math.round(Number(x.cost_cents));
    return { ...x, qty: Number(x.qty), gross_cents: gross, cost_cents: cost, profit_cents: cost == null ? null : gross - cost };
  });
  const shopRows = shops.rows.map((s) => ({ ...s, gross_cents: Number(s.gross_cents) }));
  const days = Math.round((Date.parse(opts.to) - Date.parse(opts.from)) / 86_400_000) + 1;
  return {
    items: rows,
    grid: grid.rows.map((g) => ({ ...g, gross_cents: Number(g.gross_cents) })),
    shops: shopRows,
    total: { gross_cents: shopRows.reduce((t, s) => t + s.gross_cents, 0), orders: shopRows.reduce((t, s) => t + s.orders, 0), days },
    since: since.rows[0]?.since ?? null,
  };
}

export type Seasonal = {
  year: number;
  months: { month: number; this_cents: number; last_cents: number; /** last year's same days, for the month under way */ last_same_days_cents: number | null }[];
  shops: { location_id: string | null; name: string; this_cents: number; last_cents: number }[];
  /** the comparison runs to this date in each year: the whole year, or up to today in the year under way */
  through: { this: string; last: string };
};

/** income month by month, this year against last, from the books; one shop or all of them */
export async function seasonal(db: Queryable, companyId: string, opts: { year: number; today: string; locationId?: string | null }): Promise<Seasonal> {
  const y = opts.year;
  const current = Number(opts.today.slice(0, 4)) === y;
  const thisEnd = current ? opts.today : `${y}-12-31`;
  // the same day last year (Feb 29 becomes Feb 28)
  const lastEnd = current ? `${y - 1}-${opts.today.slice(5) === "02-29" ? "02-28" : opts.today.slice(5)}` : `${y - 1}-12-31`;
  const loc = `($3::text is null or (case when $3::text = 'none' then t.location_id is null else t.location_id::text = $3::text end))`;
  const joins = `from ledger_entries e join accounts a on a.id = e.account_id and a.account_type = 'income' join transactions t on t.id = e.transaction_id`;
  const income = `${joins} where e.company_id = $1 and ${loc}`;
  const [months, shops, mtd] = await Promise.all([
    db.query<{ yr: number; mo: number; cents: string }>(
      `select extract(year from e.txn_date)::int as yr, extract(month from e.txn_date)::int as mo, sum(e.credit_cents - e.debit_cents)::text as cents
         ${income} and e.txn_date between make_date($2::int - 1, 1, 1) and make_date($2::int, 12, 31) group by 1, 2`, [companyId, y, opts.locationId ?? null]),
    db.query<{ location_id: string | null; name: string | null; this_cents: string; last_cents: string }>(
      `select t.location_id, l.name,
              coalesce(sum(e.credit_cents - e.debit_cents) filter (where e.txn_date between make_date($2::int, 1, 1) and $4::date), 0) as this_cents,
              coalesce(sum(e.credit_cents - e.debit_cents) filter (where e.txn_date between make_date($2::int - 1, 1, 1) and $5::date), 0) as last_cents
         ${joins} left join locations l on l.id = t.location_id
        where e.company_id = $1 and ${loc} and e.txn_date between make_date($2::int - 1, 1, 1) and $4::date
        group by t.location_id, l.name order by 3 desc`, [companyId, y, opts.locationId ?? null, thisEnd, lastEnd]),
    current ? db.query<{ cents: string }>(
      `select coalesce(sum(e.credit_cents - e.debit_cents), 0)::text as cents ${income} and e.txn_date between date_trunc('month', $2::date)::date and $2::date`,
      [companyId, lastEnd, opts.locationId ?? null]) : Promise.resolve(null),
  ]);
  const get = (yr: number, mo: number) => Number(months.rows.find((r) => r.yr === yr && r.mo === mo)?.cents ?? 0);
  const curMonth = current ? Number(opts.today.slice(5, 7)) : 0;
  return {
    year: y,
    months: Array.from({ length: 12 }, (_, i) => ({
      month: i + 1, this_cents: get(y, i + 1), last_cents: get(y - 1, i + 1),
      last_same_days_cents: i + 1 === curMonth && mtd ? Number(mtd.rows[0].cents) : null,
    })),
    shops: shops.rows.map((s) => ({ location_id: s.location_id, name: s.name ?? "No location", this_cents: Number(s.this_cents), last_cents: Number(s.last_cents) })),
    through: { this: thisEnd, last: lastEnd },
  };
}

export type AddOnRow = { name: string; lines: number; with_addon: number; addon_cents: number; top: { name: string; times: number }[] };

/**
 * Which add-ons go with which drinks, from Square's order lines between two dates. An add-on's line
 * is kept under its drink's line ("<drink line>:m<id>"), so each add-on is matched to the drink it
 * was added to, not just the same order. Refunds are left out.
 */
export async function addOnsByItem(db: Queryable, companyId: string, opts: { from: string; to: string; tz: string; locationId?: string | null }): Promise<AddOnRow[]> {
  const where = `s.company_id = $1 and s.closed_at >= ($2::date)::timestamp at time zone $4 and s.closed_at < ($3::date + 1)::timestamp at time zone $4
                 and ($5::uuid is null or s.location_id = $5::uuid) and s.qty > 0`;
  const args = [companyId, opts.from, opts.to, opts.tz, opts.locationId ?? null];
  const r = await db.query<{ item: string; lines: number; with_addon: number; addon_cents: string; top: { name: string; times: number }[] | null }>(
    `with items as (select s.ref, s.name from square_sales s where ${where} and s.kind = 'item'),
          adds as (select regexp_replace(s.ref, ':m[^:]*$', '') as parent, s.name, s.gross_cents from square_sales s where ${where} and s.kind = 'addon'),
          per_line as (select i.ref, i.name, count(a.parent)::int as n, coalesce(sum(a.gross_cents), 0) as cents from items i left join adds a on a.parent = i.ref group by i.ref, i.name),
          pairs as (select i.name as item, a.name, count(*)::int as times, row_number() over (partition by i.name order by count(*) desc, a.name) as rk
                      from items i join adds a on a.parent = i.ref group by i.name, a.name)
     select p.name as item, count(*)::int as lines, count(*) filter (where p.n > 0)::int as with_addon, sum(p.cents)::text as addon_cents,
            (select json_agg(json_build_object('name', x.name, 'times', x.times) order by x.rk) from pairs x where x.item = p.name and x.rk <= 3) as top
       from per_line p group by p.name having count(*) filter (where p.n > 0) > 0
      order by count(*) filter (where p.n > 0) desc, count(*) desc limit 20`, args);
  return r.rows.map((x) => ({ name: x.item, lines: x.lines, with_addon: x.with_addon, addon_cents: Number(x.addon_cents), top: x.top ?? [] }));
}
