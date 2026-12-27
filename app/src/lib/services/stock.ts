import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { isPrintable } from "@/lib/stock/code128";
import { UserError } from "./lists";

/**
 * Stock: counts of what the shops keep, apart from the books (see migration 0029). On hand is the
 * sum of an item's moves at a location. Scanning a barcode finds the item and how many one scan
 * means; labels printed here carry codes made here (LS000001), bought things keep their own.
 */

export const KINDS = { received: 1, returned: 1, used: -1, sold: -1, waste: -1 } as const;
export type MoveKind = keyof typeof KINDS | "count" | "moved";
const num = (v: string | number | null) => (v == null ? null : Number(v));
const qty = z.coerce.number().positive("Enter more than zero").max(1e9);
/** a number that may be left blank */
const blankable = <T extends z.ZodType>(inner: T) => z.preprocess((v) => (v === "" || v == null ? null : v), inner.nullable()).optional().transform((v) => v ?? null);
const optQty = blankable(z.coerce.number().min(0, "Enter zero or more").max(1e9));
/** dollars as typed ("$1.67", "12.50") → cents, to a tenth of a cent so a pump of syrup can cost 8.3¢ */
const optDollars = z.preprocess((v) => (typeof v === "string" ? v.replace(/[$,\s]/g, "") : v),
  blankable(z.coerce.number({ error: "Enter an amount, like 1.67" }).min(0, "Enter zero or more").max(1e7))).transform((d) => (d == null ? null : Math.round(d * 1000) / 10));

/** what a scanner gives, made comparable: a UPC read as EAN-13 has a leading 0 */
export function codeForms(raw: string): string[] {
  const c = raw.trim();
  if (/^0\d{12}$/.test(c)) return [c, c.slice(1)];
  if (/^\d{12}$/.test(c)) return [c, `0${c}`];
  return [c];
}

export const itemInput = z.object({
  name: z.string().trim().min(1, "Enter a name").max(100),
  unit: z.string().trim().min(1, "Enter what you count it in").max(30).default("each"),
  madeHere: z.boolean().default(false),
  reorderAt: optQty,
  shelfDays: blankable(z.coerce.number().int("Enter whole days").min(1, "Enter 1 or more").max(3650)),
  /** the shop or supplier it's bought from, for the shopping list */
  buyFrom: z.string().trim().max(60).optional().transform((v) => v || null),
  /** how many to have after buying more */
  orderUpTo: blankable(z.coerce.number().positive("Enter more than zero").max(1e9)),
  /** what one unit costs, in dollars; stored as cents */
  unitCost: optDollars,
  /** a barcode to start with; blank for an item labelled here gets one made */
  barcode: z.string().trim().max(48).optional().transform((v) => v || null),
  /** what's on hand now, at `locationId` */
  startQty: optQty,
  locationId: z.string().uuid().nullable().optional(),
});

export const barcodeInput = z.object({
  code: z.string().trim().min(1, "Scan or type the barcode").max(48),
  perScan: qty.default(1),
  label: z.string().trim().max(40).optional().transform((v) => v || null),
});

const dup = (e: unknown) => (e as { code?: string }).code === "23505";

/** the next code for a label printed here: LS000001, LS000002… */
async function nextCode(tx: Queryable, companyId: string): Promise<string> {
  const r = await tx.query<{ n: number }>(
    `select coalesce(max(substring(code from 3)::int), 0) + 1 as n from stock_barcodes where company_id = $1 and code ~ '^LS[0-9]{6}$'`, [companyId]);
  return `LS${String(r.rows[0].n).padStart(6, "0")}`;
}

async function insertBarcode(tx: Queryable, companyId: string, itemId: string, b: z.infer<typeof barcodeInput>) {
  if (!isPrintable(b.code)) throw new UserError("A barcode can only have letters, digits and ordinary symbols", "code");
  const taken = (await tx.query<{ name: string }>(
    `select i.name from stock_barcodes b join stock_items i on i.id = b.stock_item_id where b.company_id = $1 and b.code = any($2::text[])`, [companyId, codeForms(b.code)])).rows[0];
  if (taken) throw new UserError(`That barcode is already on ${taken.name}`, "code");
  await tx.query(`insert into stock_barcodes (company_id, stock_item_id, code, per_scan, label) values ($1,$2,$3,$4,$5)`, [companyId, itemId, b.code, b.perScan, b.label]);
}

export async function createStockItem(db: Pick<Db, "transaction">, companyId: string, raw: z.input<typeof itemInput>, today?: string): Promise<string> {
  const s = itemInput.parse(raw);
  return db.transaction(async (tx) => {
    let id: string;
    try {
      id = (await tx.query<{ id: string }>(
        `insert into stock_items (company_id, name, unit, made_here, reorder_at, shelf_days, buy_from, order_up_to, unit_cost_cents, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,app_auth.uid()) returning id`,
        [companyId, s.name, s.unit, s.madeHere, s.reorderAt, s.shelfDays, s.buyFrom, s.orderUpTo, s.unitCost],
      )).rows[0].id;
    } catch (e) {
      if (dup(e)) throw new UserError(`There’s already an item called ${s.name}`, "name");
      throw e;
    }
    const code = s.barcode ?? (s.madeHere ? await nextCode(tx, companyId) : null);
    if (code) await insertBarcode(tx, companyId, id, { code, perScan: 1, label: null });
    if (s.startQty) await applyMove(tx, companyId, { itemId: id, kind: "count", qty: s.startQty, locationId: s.locationId ?? null, source: "manual", note: "Starting count" });
    void today;
    return id;
  });
}

export async function updateStockItem(db: Queryable, companyId: string, id: string, raw: z.input<typeof itemInput>): Promise<void> {
  const s = itemInput.parse(raw);
  try {
    const r = await db.query(
      `update stock_items set name = $3, unit = $4, made_here = $5, reorder_at = $6, shelf_days = $7, buy_from = $8, order_up_to = $9, unit_cost_cents = $10
        where id = $1 and company_id = $2 returning id`,
      [id, companyId, s.name, s.unit, s.madeHere, s.reorderAt, s.shelfDays, s.buyFrom, s.orderUpTo, s.unitCost]);
    if (!r.rows.length) throw new UserError("That item isn’t there any more");
  } catch (e) {
    if (dup(e)) throw new UserError(`There’s already an item called ${s.name}`, "name");
    throw e;
  }
}

/** what one unit costs, in dollars typed (blank clears it), from the profit page */
export async function setUnitCost(db: Queryable, companyId: string, id: string, dollars: string): Promise<number | null> {
  const r = z.object({ c: optDollars }).safeParse({ c: dollars });
  if (!r.success) throw new UserError(r.error.issues[0]?.message ?? "Enter an amount", "cost");
  const u = await db.query(`update stock_items set unit_cost_cents = $3 where id = $1 and company_id = $2 returning id`, [id, companyId, r.data.c]);
  if (!u.rows.length) throw new UserError("That item isn’t there any more");
  return r.data.c;
}

export async function setStockItemActive(db: Queryable, companyId: string, id: string, active: boolean) {
  await db.query(`update stock_items set is_active = $3 where id = $1 and company_id = $2`, [id, companyId, active]);
}

export async function addBarcode(db: Pick<Db, "transaction">, companyId: string, itemId: string, raw: z.input<typeof barcodeInput>) {
  const b = barcodeInput.parse(raw);
  await db.transaction(async (tx) => {
    if (!(await tx.query(`select 1 from stock_items where id = $1 and company_id = $2`, [itemId, companyId])).rows.length) throw new UserError("That item isn’t there any more");
    await insertBarcode(tx, companyId, itemId, b);
  });
}

/** a new code for labels printed here */
export async function makeLabelCode(db: Pick<Db, "transaction">, companyId: string, itemId: string): Promise<string> {
  return db.transaction(async (tx) => {
    const code = await nextCode(tx, companyId);
    await insertBarcode(tx, companyId, itemId, { code, perScan: 1, label: null });
    return code;
  });
}

export async function removeBarcode(db: Queryable, companyId: string, barcodeId: string) {
  await db.query(`delete from stock_barcodes where id = $1 and company_id = $2`, [barcodeId, companyId]);
}

export type Scanned = { itemId: string; name: string; unit: string; perScan: number; label: string | null; code: string; onHand: number; active: boolean };

/** what a scanned code is, with what's on hand at the location */
export async function lookupCode(db: Queryable, companyId: string, raw: string, locationId: string | null): Promise<Scanned | null> {
  const r = (await db.query<{ item_id: string; name: string; unit: string; per_scan: string; label: string | null; code: string; is_active: boolean }>(
    `select i.id as item_id, i.name, i.unit, b.per_scan::text, b.label, b.code, i.is_active from stock_barcodes b join stock_items i on i.id = b.stock_item_id
      where b.company_id = $1 and b.code = any($2::text[]) limit 1`, [companyId, codeForms(raw)])).rows[0];
  if (!r) return null;
  return { itemId: r.item_id, name: r.name, unit: r.unit, perScan: Number(r.per_scan), label: r.label, code: r.code, active: r.is_active, onHand: (await onHandAt(db, companyId, [r.item_id], locationId)).get(r.item_id) ?? 0 };
}

/** on hand per item at one location (null: moves with no location) */
export async function onHandAt(db: Queryable, companyId: string, itemIds: string[], locationId: string | null): Promise<Map<string, number>> {
  const r = await db.query<{ id: string; q: string }>(
    `select stock_item_id as id, sum(qty)::text as q from stock_moves where company_id = $1 and stock_item_id = any($2::uuid[]) and location_id is not distinct from $3::uuid group by stock_item_id`,
    [companyId, itemIds, locationId]);
  return new Map(r.rows.map((x) => [x.id, Number(x.q)]));
}

export const moveInput = z.object({
  itemId: z.string().uuid(),
  kind: z.enum(["received", "used", "sold", "returned", "waste", "count"]),
  /** how many for a move; what's actually there for a count */
  qty: z.coerce.number().min(0).max(1e9),
  locationId: z.string().uuid().nullable().default(null),
  source: z.enum(["scan", "manual"]).default("manual"),
  note: z.string().trim().max(300).optional().transform((v) => v || null),
});

export async function applyMove(tx: Queryable, companyId: string, m: z.infer<typeof moveInput> | (Omit<z.infer<typeof moveInput>, "source"> & { source: "scan" | "manual" })): Promise<{ id: string | null; onHand: number }> {
  const have = (await onHandAt(tx, companyId, [m.itemId], m.locationId)).get(m.itemId) ?? 0;
  const delta = m.kind === "count" ? Math.round((m.qty - have) * 1000) / 1000 : KINDS[m.kind] * m.qty;
  if (m.kind !== "count" && m.qty === 0) throw new UserError("Enter more than zero", "qty");
  if (delta === 0) return { id: null, onHand: have };
  const r = await tx.query<{ id: string }>(
    `insert into stock_moves (company_id, stock_item_id, location_id, qty, kind, source, note, created_by) values ($1,$2,$3,$4,$5,$6,$7,app_auth.uid()) returning id`,
    [companyId, m.itemId, m.locationId, delta, m.kind, m.source, m.note]);
  return { id: r.rows[0].id, onHand: Math.round((have + delta) * 1000) / 1000 };
}

/** adds, takes away or counts; returns the move (null when a count changed nothing) and what's on hand after */
export async function recordMove(db: Pick<Db, "transaction">, companyId: string, raw: z.input<typeof moveInput>) {
  const m = moveInput.parse(raw);
  return db.transaction(async (tx) => {
    if (!(await tx.query(`select 1 from stock_items where id = $1 and company_id = $2`, [m.itemId, companyId])).rows.length) throw new UserError("That item isn’t there any more");
    if (m.locationId && !(await tx.query(`select 1 from locations where id = $1 and company_id = $2`, [m.locationId, companyId])).rows.length) throw new UserError("Choose a location");
    return applyMove(tx, companyId, m);
  });
}

export const transferInput = z.object({
  itemId: z.string().uuid(),
  fromId: z.string().uuid({ error: "Choose where it came from" }),
  toId: z.string().uuid({ error: "Choose where it went" }),
  qty,
  source: z.enum(["scan", "manual"]).default("manual"),
  note: z.string().trim().max(300).optional().transform((v) => v || null),
});

/** stock carried from one shop to another: out of one and into the other, as one change */
export async function recordTransfer(db: Pick<Db, "transaction">, companyId: string, raw: z.input<typeof transferInput>): Promise<{ id: string; onHandFrom: number; onHandTo: number }> {
  const t = transferInput.parse(raw);
  if (t.fromId === t.toId) throw new UserError("Choose two different shops", "toId");
  return db.transaction(async (tx) => {
    if (!(await tx.query(`select 1 from stock_items where id = $1 and company_id = $2`, [t.itemId, companyId])).rows.length) throw new UserError("That item isn’t there any more");
    const locs = (await tx.query<{ id: string; name: string }>(`select id, name from locations where company_id = $1 and id = any($2::uuid[])`, [companyId, [t.fromId, t.toId]])).rows;
    if (locs.length !== 2) throw new UserError("Choose a shop", "toId");
    const name = (id: string) => locs.find((l) => l.id === id)!.name;
    const r = await tx.query<{ id: string }>(
      `with t as (select gen_random_uuid() as tid)
       insert into stock_moves (company_id, stock_item_id, location_id, qty, kind, source, note, transfer_id, created_by)
       select $1, $2, x.loc, x.q, 'moved', $5, $6, t.tid, app_auth.uid() from t, (values ($3::uuid, -$7::numeric, 1), ($4::uuid, $7::numeric, 2)) as x(loc, q, n)
       order by x.n returning id`,
      [companyId, t.itemId, t.fromId, t.toId, t.source, t.note ?? `${name(t.fromId)} → ${name(t.toId)}`, t.qty]);
    const at = async (l: string) => (await onHandAt(tx, companyId, [t.itemId], l)).get(t.itemId) ?? 0;
    return { id: r.rows[0].id, onHandFrom: await at(t.fromId), onHandTo: await at(t.toId) };
  });
}

/** takes back a scan or a typed change (both halves of a move between shops). Square's are put right in Square. */
export async function undoMove(db: Queryable, companyId: string, moveId: string): Promise<void> {
  const r = await db.query(
    `delete from stock_moves m where m.company_id = $2 and m.source <> 'square'
        and (m.id = $1 or m.transfer_id = (select transfer_id from stock_moves where id = $1 and company_id = $2)) returning id`, [moveId, companyId]);
  if (!r.rows.length) throw new UserError("That change can’t be undone here");
}

/** bought on a supply run: each line received at the shop */
export const receiveInput = z.object({
  locationId: z.string().uuid().nullable().default(null),
  lines: z.array(z.object({ itemId: z.string().uuid(), qty })).min(1, "Tick what you bought").max(200),
});
export async function receiveMany(db: Pick<Db, "transaction">, companyId: string, raw: z.input<typeof receiveInput>): Promise<number> {
  const s = receiveInput.parse(raw);
  return db.transaction(async (tx) => {
    if (s.locationId && !(await tx.query(`select 1 from locations where id = $1 and company_id = $2`, [s.locationId, companyId])).rows.length) throw new UserError("Choose a shop");
    let n = 0;
    for (const l of s.lines) {
      if (!(await tx.query(`select 1 from stock_items where id = $1 and company_id = $2`, [l.itemId, companyId])).rows.length) continue;
      await applyMove(tx, companyId, { itemId: l.itemId, kind: "received", qty: l.qty, locationId: s.locationId, source: "manual", note: "Bought (shopping list)" });
      n++;
    }
    return n;
  });
}

export type StockRow = {
  id: string; name: string; unit: string; made_here: boolean; reorder_at: number | null; shelf_days: number | null; is_active: boolean;
  buy_from: string | null; order_up_to: number | null; unit_cost_cents: number | null;
  on_hand: number; by_location: { location_id: string | null; qty: number }[]; codes: { id: string; code: string; per_scan: number; label: string | null }[];
  last_moved: string | null; low: boolean;
};

export async function listStock(db: Queryable, companyId: string, opts: { includeInactive?: boolean; id?: string } = {}): Promise<StockRow[]> {
  const r = await db.query<Omit<StockRow, "low" | "on_hand" | "reorder_at" | "order_up_to" | "unit_cost_cents"> & { reorder_at: string | null; order_up_to: string | null; unit_cost_cents: string | null; on_hand: string; by_location: { location_id: string | null; qty: string }[]; codes: { id: string; code: string; per_scan: string; label: string | null }[] }>(
    `select i.id, i.name, i.unit, i.made_here, i.reorder_at::text, i.shelf_days, i.is_active, i.buy_from, i.order_up_to::text, i.unit_cost_cents::text,
            coalesce((select sum(m.qty) from stock_moves m where m.stock_item_id = i.id), 0)::text as on_hand,
            coalesce((select json_agg(json_build_object('location_id', x.location_id, 'qty', x.q::text)) from
              (select m.location_id, sum(m.qty) as q from stock_moves m where m.stock_item_id = i.id group by m.location_id having sum(m.qty) <> 0) x), '[]') as by_location,
            coalesce((select json_agg(json_build_object('id', b.id, 'code', b.code, 'per_scan', b.per_scan::text, 'label', b.label) order by b.created_at) from stock_barcodes b where b.stock_item_id = i.id), '[]') as codes,
            (select to_char(max(m.occurred_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') from stock_moves m where m.stock_item_id = i.id) as last_moved
       from stock_items i where i.company_id = $1 and ($2 or i.is_active) and ($3::uuid is null or i.id = $3::uuid)
      order by lower(i.name)`,
    [companyId, !!opts.includeInactive || !!opts.id, opts.id ?? null]);
  return r.rows.map((x) => {
    const onHand = Number(x.on_hand), reorder = num(x.reorder_at);
    return {
      ...x, on_hand: onHand, reorder_at: reorder, order_up_to: num(x.order_up_to), unit_cost_cents: num(x.unit_cost_cents),
      by_location: x.by_location.map((b) => ({ location_id: b.location_id, qty: Number(b.qty) })),
      codes: x.codes.map((c) => ({ ...c, per_scan: Number(c.per_scan) })),
      low: x.is_active && reorder != null && onHand <= reorder,
    };
  });
}

export type StockMove = { id: string; qty: number; kind: MoveKind; source: string; note: string | null; occurred_at: string; location: string | null; other_location: string | null };
export async function stockHistory(db: Queryable, companyId: string, itemId: string, limit = 100): Promise<StockMove[]> {
  const r = await db.query<Omit<StockMove, "qty"> & { qty: string }>(
    `select m.id, m.qty::text, m.kind, m.source, m.note, to_char(m.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as occurred_at, l.name as location,
            (select l2.name from stock_moves o join locations l2 on l2.id = o.location_id where o.transfer_id = m.transfer_id and o.id <> m.id limit 1) as other_location
       from stock_moves m left join locations l on l.id = m.location_id
      where m.company_id = $1 and m.stock_item_id = $2 order by m.occurred_at desc, m.created_at desc limit $3`, [companyId, itemId, limit]);
  return r.rows.map((x) => ({ ...x, qty: Number(x.qty) }));
}

/** for Home: active items at or under their reorder level */
export async function lowStock(db: Queryable, companyId: string): Promise<{ id: string; name: string }[]> {
  return (await db.query<{ id: string; name: string }>(
    `select i.id, i.name from stock_items i where i.company_id = $1 and i.is_active and i.reorder_at is not null
        and coalesce((select sum(qty) from stock_moves m where m.stock_item_id = i.id), 0) <= i.reorder_at order by lower(i.name)`, [companyId])).rows;
}

export type ShoppingRow = { id: string; name: string; unit: string; buy_from: string | null; on_hand: number; reorder_at: number | null; order_up_to: number | null; low: boolean; suggest: number | null };

/**
 * What to buy: items at or under their running-low level, at one shop or across all of them, with
 * how many brings each back up to its order-up-to level. `all` lists every active item.
 */
export async function shoppingList(db: Queryable, companyId: string, opts: { locationId?: string | null; all?: boolean } = {}): Promise<ShoppingRow[]> {
  const rows = await listStock(db, companyId);
  return rows.flatMap((r) => {
    const onHand = opts.locationId ? r.by_location.find((b) => b.location_id === opts.locationId)?.qty ?? 0 : r.on_hand;
    const low = r.reorder_at != null && onHand <= r.reorder_at;
    if (!low && !opts.all) return [];
    const suggest = r.order_up_to != null ? Math.max(0, Math.ceil((r.order_up_to - onHand) * 1000) / 1000) : null;
    return [{ id: r.id, name: r.name, unit: r.unit, buy_from: r.buy_from, on_hand: onHand, reorder_at: r.reorder_at, order_up_to: r.order_up_to, low, suggest }];
  }).sort((a, b) => (a.buy_from ?? "\uffff").localeCompare(b.buy_from ?? "\uffff") || a.name.localeCompare(b.name));
}

export { shoppingText } from "@/lib/stock/shopping";

/** the places items are bought, for suggestions */
export async function buyFromPlaces(db: Queryable, companyId: string): Promise<string[]> {
  return (await db.query<{ p: string }>(`select distinct buy_from as p from stock_items where company_id = $1 and buy_from is not null order by 1`, [companyId])).rows.map((r) => r.p);
}
