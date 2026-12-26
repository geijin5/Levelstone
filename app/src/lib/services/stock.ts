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
export type MoveKind = keyof typeof KINDS | "count";
const num = (v: string | number | null) => (v == null ? null : Number(v));
const qty = z.coerce.number().positive("Enter more than zero").max(1e9);
/** a number that may be left blank */
const blankable = <T extends z.ZodType>(inner: T) => z.preprocess((v) => (v === "" || v == null ? null : v), inner.nullable()).optional().transform((v) => v ?? null);
const optQty = blankable(z.coerce.number().min(0, "Enter zero or more").max(1e9));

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
        `insert into stock_items (company_id, name, unit, made_here, reorder_at, shelf_days, created_by) values ($1,$2,$3,$4,$5,$6,app_auth.uid()) returning id`,
        [companyId, s.name, s.unit, s.madeHere, s.reorderAt, s.shelfDays],
      )).rows[0].id;
    } catch (e) {
      if (dup(e)) throw new UserError(`There’s already an item called ${s.name}`, "name");
      throw e;
    }
    const code = s.barcode ?? (s.madeHere ? await nextCode(tx, companyId) : null);
    if (code) await insertBarcode(tx, companyId, id, { code, perScan: 1, label: null });
    if (s.startQty) await move(tx, companyId, { itemId: id, kind: "count", qty: s.startQty, locationId: s.locationId ?? null, source: "manual", note: "Starting count" });
    void today;
    return id;
  });
}

export async function updateStockItem(db: Queryable, companyId: string, id: string, raw: z.input<typeof itemInput>): Promise<void> {
  const s = itemInput.parse(raw);
  try {
    const r = await db.query(`update stock_items set name = $3, unit = $4, made_here = $5, reorder_at = $6, shelf_days = $7 where id = $1 and company_id = $2 returning id`,
      [id, companyId, s.name, s.unit, s.madeHere, s.reorderAt, s.shelfDays]);
    if (!r.rows.length) throw new UserError("That item isn’t there any more");
  } catch (e) {
    if (dup(e)) throw new UserError(`There’s already an item called ${s.name}`, "name");
    throw e;
  }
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
async function onHandAt(db: Queryable, companyId: string, itemIds: string[], locationId: string | null): Promise<Map<string, number>> {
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

async function move(tx: Queryable, companyId: string, m: z.infer<typeof moveInput> | (Omit<z.infer<typeof moveInput>, "source"> & { source: "scan" | "manual" })): Promise<{ id: string | null; onHand: number }> {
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
    return move(tx, companyId, m);
  });
}

/** takes back a scan or a typed change. Square's are put right in Square. */
export async function undoMove(db: Queryable, companyId: string, moveId: string): Promise<void> {
  const r = await db.query(`delete from stock_moves where id = $1 and company_id = $2 and source <> 'square' returning id`, [moveId, companyId]);
  if (!r.rows.length) throw new UserError("That change can’t be undone here");
}

export type StockRow = {
  id: string; name: string; unit: string; made_here: boolean; reorder_at: number | null; shelf_days: number | null; is_active: boolean;
  on_hand: number; by_location: { location_id: string | null; qty: number }[]; codes: { id: string; code: string; per_scan: number; label: string | null }[];
  last_moved: string | null; low: boolean;
};

export async function listStock(db: Queryable, companyId: string, opts: { includeInactive?: boolean; id?: string } = {}): Promise<StockRow[]> {
  const r = await db.query<Omit<StockRow, "low" | "on_hand" | "reorder_at"> & { reorder_at: string | null; on_hand: string; by_location: { location_id: string | null; qty: string }[]; codes: { id: string; code: string; per_scan: string; label: string | null }[] }>(
    `select i.id, i.name, i.unit, i.made_here, i.reorder_at::text, i.shelf_days, i.is_active,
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
      ...x, on_hand: onHand, reorder_at: reorder,
      by_location: x.by_location.map((b) => ({ location_id: b.location_id, qty: Number(b.qty) })),
      codes: x.codes.map((c) => ({ ...c, per_scan: Number(c.per_scan) })),
      low: x.is_active && reorder != null && onHand <= reorder,
    };
  });
}

export type StockMove = { id: string; qty: number; kind: MoveKind; source: string; note: string | null; occurred_at: string; location: string | null };
export async function stockHistory(db: Queryable, companyId: string, itemId: string, limit = 100): Promise<StockMove[]> {
  const r = await db.query<Omit<StockMove, "qty"> & { qty: string }>(
    `select m.id, m.qty::text, m.kind, m.source, m.note, to_char(m.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as occurred_at, l.name as location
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
