import { z } from "zod";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { cents, squareStock, SquareError, type SquareStockApi, type SquareOrder } from "@/lib/banking/square";
import { liveToken } from "./square-feed";
import { stockAlertsQuietly } from "./alerts";
import { UserError } from "./lists";

/**
 * Square sales into Stock. Each Square item (a variation, like "Loaded tea · Large") or add-on
 * (a modifier, like "Add Red Bull") is linked to the stock it uses up, and how much each sale takes:
 * a cone and 0.05 of a tub, one can, a pump's share of a syrup bottle. Every completed order's lines
 * are then taken off at the order's location, and itemized refunds put back. Nothing touches the
 * books: the money from these sales already comes in through the Square feed.
 *
 * A link counts sales from when it was made, so stock counted before it isn't taken off twice.
 * An order line is read once (external_ref), so reading the same hours again changes nothing.
 *
 * Every line is also kept in square_sales, linked or not, for the best-sellers report. A new
 * connection reads back BACKFILL_DAYS for it.
 */

/** reads overlap by this much, for orders Square closes a little late */
const OVERLAP_MS = 2 * 3_600_000;
export const BACKFILL_DAYS = 90;
const WINDOW_MS = 14 * 86_400_000;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export type SquareItem = {
  connection_id: string; object_id: string; kind: "variation" | "modifier"; name: string; option_name: string | null; sku: string | null; upc: string | null;
  links: { stock_item_id: string; name: string; unit: string; per_sale: number }[];
  /** a stock item with the same barcode as this item's SKU or UPC, when it isn't linked yet */
  match: { id: string; name: string } | null;
};

export type StockSquareState = {
  connections: { id: string; name: string; status: string; orders_synced_at: string | null; orders_error: string | null; catalog: number }[];
  items: SquareItem[];
};

export async function stockSquareState(db: Queryable, companyId: string): Promise<StockSquareState> {
  const connections = (await db.query<StockSquareState["connections"][number]>(
    `select c.id, c.institution_name as name, c.status, to_char(c.orders_synced_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as orders_synced_at, c.orders_error,
            (select count(*)::int from stock_square_catalog k where k.connection_id = c.id) as catalog
       from bank_connections c where c.company_id = $1 and c.provider = 'square' and c.status <> 'disconnected' order by c.created_at`, [companyId])).rows;
  const items = (await db.query<Omit<SquareItem, "links" | "match"> & { links: { stock_item_id: string; name: string; unit: string; per_sale: string }[]; match: { id: string; name: string } | null }>(
    `select k.connection_id, k.object_id, k.kind, k.name, k.option_name, k.sku, k.upc,
            coalesce((select json_agg(json_build_object('stock_item_id', i.id, 'name', i.name, 'unit', i.unit, 'per_sale', l.per_sale::text) order by lower(i.name))
                        from stock_square_links l join stock_items i on i.id = l.stock_item_id where l.connection_id = k.connection_id and l.object_id = k.object_id), '[]') as links,
            (select json_build_object('id', i.id, 'name', i.name) from stock_barcodes b join stock_items i on i.id = b.stock_item_id
              where b.company_id = k.company_id and i.is_active and b.code = any(array_remove(array[k.sku, k.upc, '0' || k.upc, substring(k.upc from 2)], null)) limit 1) as match
       from stock_square_catalog k join bank_connections c on c.id = k.connection_id and c.status <> 'disconnected'
      where k.company_id = $1 order by k.kind desc, lower(k.name), lower(coalesce(k.option_name, ''))`, [companyId])).rows;
  return { connections, items: items.map((i) => ({ ...i, links: i.links.map((l) => ({ ...l, per_sale: Number(l.per_sale) })), match: i.links.length ? null : i.match })) };
}

export const linksInput = z.object({
  connectionId: z.string().uuid(),
  objectId: z.string().min(1).max(100),
  links: z.array(z.object({ stockItemId: z.string().uuid(), perSale: z.coerce.number().positive("Enter more than zero").max(1e6) })).max(20),
});

/** what one Square item uses up; an empty list unlinks it. A link kept as it was keeps its start. */
export async function setSquareLinks(db: Queryable, companyId: string, raw: z.input<typeof linksInput>): Promise<void> {
  const s = linksInput.parse(raw);
  if (new Set(s.links.map((l) => l.stockItemId)).size !== s.links.length) throw new UserError("Each stock item once, please");
  const known = (await db.query(`select 1 from stock_square_catalog where connection_id = $1 and object_id = $2 and company_id = $3`, [s.connectionId, s.objectId, companyId])).rows.length;
  if (!known) throw new UserError("That Square item isn’t there any more. Refresh the list from Square.");
  await db.query(`delete from stock_square_links where connection_id = $1 and object_id = $2 and company_id = $3 and not stock_item_id = any($4::uuid[])`,
    [s.connectionId, s.objectId, companyId, s.links.map((l) => l.stockItemId)]);
  for (const l of s.links) {
    await db.query(
      `insert into stock_square_links (company_id, connection_id, object_id, stock_item_id, per_sale)
       select $1, $2, $3, i.id, $5 from stock_items i where i.id = $4 and i.company_id = $1
       on conflict (connection_id, object_id, stock_item_id) do update set per_sale = excluded.per_sale`,
      [companyId, s.connectionId, s.objectId, l.stockItemId, l.perSale]);
  }
}

type Conn = { id: string; company_id: string; status: string; access_token_enc: string | null; orders_synced_at: string | null; location_map: Record<string, string | null> | null };
async function lockConn(tx: Queryable, connectionId: string): Promise<Conn | undefined> {
  return (await tx.query<Conn>(
    `select c.id, c.company_id, c.status, s.access_token_enc, c.orders_synced_at::text, c.location_map
       from bank_connections c left join bank_connection_secrets s on s.connection_id = c.id
      where c.id = $1 and c.provider = 'square' for update of c skip locked`, [connectionId])).rows[0];
}

export type StockSyncResult = { moves: number; orders: number } | { skipped: "busy" | "disconnected" | "needs_scopes" | "error"; message?: string };

async function failed(tx: Queryable, id: string, e: unknown): Promise<StockSyncResult> {
  const err = e instanceof SquareError ? e : new SquareError("UNREACHABLE", (e as Error).message, 0);
  // a connection made before items were asked for: money keeps coming, items need a new sign-in
  const scopes = err.code === "INSUFFICIENT_SCOPES" || err.status === 403;
  await tx.query(`update bank_connections set orders_error = $2 where id = $1`, [id, scopes ? "scopes" : err.code.slice(0, 60)]);
  console.error(`square stock ${id}: ${err.code} ${err.message}`);
  return { skipped: scopes ? "needs_scopes" : "error" };
}

/** reads Square's items and add-ons again, for linking */
export async function refreshSquareCatalog(base: BaseDb, connectionId: string, api: SquareStockApi = squareStock): Promise<StockSyncResult | { entries: number }> {
  return base.transaction(async (tx) => {
    const c = await lockConn(tx, connectionId);
    if (!c) return { skipped: "busy" as const };
    if (c.status === "disconnected") return { skipped: "disconnected" as const };
    let entries;
    try {
      entries = await api.catalog(await liveToken(tx, c.id, c.access_token_enc, api));
    } catch (e) {
      return failed(tx, c.id, e);
    }
    for (const e of entries) {
      await tx.query(
        `insert into stock_square_catalog (company_id, connection_id, object_id, kind, name, option_name, sku, upc, price_cents, seen_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
         on conflict (connection_id, object_id) do update set kind = excluded.kind, name = excluded.name, option_name = excluded.option_name, sku = excluded.sku, upc = excluded.upc,
           price_cents = excluded.price_cents, seen_at = now()`,
        [c.company_id, c.id, e.id, e.kind, e.name.slice(0, 200), e.option?.slice(0, 200) ?? null, e.sku?.slice(0, 100) ?? null, e.upc?.slice(0, 100) ?? null, e.priceCents ?? null]);
    }
    // gone from Square and never linked: off the list. A linked one stays, so its link isn't lost.
    await tx.query(`delete from stock_square_catalog k where k.connection_id = $1 and not k.object_id = any($2::text[])
                      and not exists (select 1 from stock_square_links l where l.connection_id = k.connection_id and l.object_id = k.object_id)`, [c.id, entries.map((e) => e.id)]);
    await tx.query(`update bank_connections set orders_error = null where id = $1 and orders_error = 'scopes'`, [c.id]);
    return { entries: entries.length };
  });
}

/** what an order takes off (and a refund puts back), by external ref */
export function orderMoves(o: SquareOrder, links: Map<string, { stockItemId: string; perSale: number; since: string }[]>): { ref: string; stockItemId: string; qty: number; note: string }[] {
  const out: { ref: string; stockItemId: string; qty: number; note: string }[] = [];
  const closed = o.closed_at ?? "";
  const take = (sign: 1 | -1, refBase: string, objectId: string | undefined, count: number, note: string) => {
    for (const l of (objectId && links.get(objectId)) || []) {
      if (closed < l.since || !Number.isFinite(count) || count === 0) continue;
      out.push({ ref: `${refBase}:${l.stockItemId}`, stockItemId: l.stockItemId, qty: r3(sign * count * l.perSale), note });
    }
  };
  for (const [i, line] of (o.line_items ?? []).entries()) {
    const n = Number(line.quantity ?? "1");
    const what = [line.name, line.variation_name && line.variation_name !== "Regular" ? line.variation_name : null].filter(Boolean).join(" · ") || "item";
    const ref = `square:${o.id}:${line.uid ?? i}`;
    take(-1, ref, line.catalog_object_id, n, `Square sale: ${what}`);
    for (const [j, m] of (line.modifiers ?? []).entries()) take(-1, `${ref}:m${m.uid ?? j}`, m.catalog_object_id, n * Number(m.quantity ?? "1"), `Square sale: ${what} · ${m.name ?? "add-on"}`);
  }
  for (const [k, ret] of (o.returns ?? []).entries()) {
    for (const [i, line] of (ret.return_line_items ?? []).entries()) {
      const n = Number(line.quantity ?? "1");
      const ref = `square:ret:${o.id}:${k}:${line.uid ?? i}`;
      take(1, ref, line.catalog_object_id, n, `Square refund: ${line.name ?? "item"}`);
      for (const [j, m] of (line.return_modifiers ?? []).entries()) take(1, `${ref}:m${m.uid ?? j}`, m.catalog_object_id, n * Number(m.quantity ?? "1"), `Square refund: ${line.name ?? "item"} · ${m.name ?? "add-on"}`);
    }
  }
  return out.filter((m) => m.qty !== 0);
}

export type SaleLine = { ref: string; objectId: string | null; kind: "item" | "addon"; name: string; option: string | null; qty: number; grossCents: number };
type AnyLine = { uid?: string; catalog_object_id?: string; name?: string; variation_name?: string; quantity?: string; gross_sales_money?: { amount?: number | string }; gross_return_money?: { amount?: number | string } };
type AnyMod = { uid?: string; catalog_object_id?: string; name?: string; quantity?: string; total_price_money?: { amount?: number | string } };
const amt = (m?: { amount?: number | string }) => cents(m as { amount: number; currency: string } | undefined);

/** an order's lines for the best-sellers report: items (less their add-ons) and add-ons, refunds negative */
export function saleLines(o: SquareOrder): SaleLine[] {
  const out: SaleLine[] = [];
  const add = (sign: 1 | -1, ref: string, line: AnyLine, mods: AnyMod[]) => {
    const n = Number(line.quantity ?? "1");
    if (!Number.isFinite(n) || n === 0) return;
    const gross = amt(line.gross_sales_money ?? line.gross_return_money);
    const modCents = mods.reduce((t, m) => t + (amt(m.total_price_money) ?? 0), 0);
    out.push({
      ref, objectId: line.catalog_object_id ?? null, kind: "item", name: (line.name || "Item").slice(0, 200),
      option: line.variation_name && line.variation_name !== "Regular" ? line.variation_name.slice(0, 200) : null,
      qty: r3(sign * n), grossCents: sign * Math.max(0, gross == null ? 0 : gross - modCents),
    });
    for (const [j, m] of mods.entries()) {
      const q = n * Number(m.quantity ?? "1");
      if (!Number.isFinite(q) || q === 0) continue;
      out.push({ ref: `${ref}:m${m.uid ?? j}`, objectId: m.catalog_object_id ?? null, kind: "addon", name: (m.name || "Add-on").slice(0, 200), option: null, qty: r3(sign * q), grossCents: sign * (amt(m.total_price_money) ?? 0) });
    }
  };
  for (const [i, line] of (o.line_items ?? []).entries()) add(1, `square:${o.id}:${line.uid ?? i}`, line, line.modifiers ?? []);
  for (const [k, ret] of (o.returns ?? []).entries()) {
    for (const [i, line] of (ret.return_line_items ?? []).entries()) add(-1, `square:ret:${o.id}:${k}:${line.uid ?? i}`, line, line.return_modifiers ?? []);
  }
  return out;
}

/** reads Square's completed orders for one connection: keeps every line for the report and takes linked ones off stock. Server only */
export async function syncSquareStock(base: BaseDb, connectionId: string, api: SquareStockApi = squareStock, now = new Date()): Promise<StockSyncResult> {
  return base.transaction(async (tx) => {
    const c = await lockConn(tx, connectionId);
    if (!c) return { skipped: "busy" as const };
    if (c.status === "disconnected") return { skipped: "disconnected" as const };
    const rows = (await tx.query<{ object_id: string; stock_item_id: string; per_sale: string; since: string }>(
      `select l.object_id, l.stock_item_id, l.per_sale::text, to_char(l.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as since
         from stock_square_links l join stock_items i on i.id = l.stock_item_id where l.connection_id = $1`, [c.id])).rows;
    const links = new Map<string, { stockItemId: string; perSale: number; since: string }[]>();
    for (const r of rows) links.set(r.object_id, [...(links.get(r.object_id) ?? []), { stockItemId: r.stock_item_id, perSale: Number(r.per_sale), since: r.since }]);
    const from = c.orders_synced_at ? Date.parse(c.orders_synced_at) - OVERLAP_MS : now.getTime() - BACKFILL_DAYS * 86_400_000;
    const end = now.toISOString();
    const orders: SquareOrder[] = [];
    try {
      const token = await liveToken(tx, c.id, c.access_token_enc, api);
      const locations = (await api.locations(token)).map((l) => l.id);
      // a couple of weeks a search, so a first read of months doesn't ask Square for everything at once
      for (let t = from; t < now.getTime(); t += WINDOW_MS) {
        orders.push(...(await api.orders(token, locations, new Date(t).toISOString(), new Date(Math.min(t + WINDOW_MS, now.getTime())).toISOString())));
      }
    } catch (e) {
      return failed(tx, c.id, e);
    }
    let moves = 0;
    for (const o of orders) {
      const loc = (c.location_map ?? {})[o.location_id ?? ""] ?? null;
      for (const l of saleLines(o)) {
        await tx.query(
          `insert into square_sales (company_id, connection_id, ref, order_id, location_id, square_location_id, closed_at, object_id, kind, name, option_name, qty, gross_cents)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict (company_id, ref) do nothing`,
          [c.company_id, c.id, l.ref.slice(0, 200), o.id, loc, o.location_id ?? null, o.closed_at ?? end, l.objectId, l.kind, l.name, l.option, l.qty, l.grossCents]);
      }
      // a sale with a customer on it: for the rewards club (rewards-square.ts)
      if (o.customer_id)
        await tx.query(
          `insert into square_order_customers (company_id, connection_id, order_id, customer_id, location_id, closed_at, total_cents, discounts)
           values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (company_id, order_id) do nothing`,
          [c.company_id, c.id, o.id, o.customer_id, loc, o.closed_at ?? end, Math.round(Number(o.total_money?.amount ?? 0)), (o.discounts ?? []).map((d) => (d.name ?? "").slice(0, 100))]);
      for (const m of orderMoves(o, links)) {
        const r = await tx.query(
          `insert into stock_moves (company_id, stock_item_id, location_id, qty, kind, source, external_ref, note, occurred_at)
           values ($1,$2,$3,$4,$5,'square',$6,$7,$8) on conflict (company_id, external_ref) where external_ref is not null do nothing returning id`,
          [c.company_id, m.stockItemId, loc, m.qty, m.qty < 0 ? "sold" : "returned", m.ref.slice(0, 200), m.note.slice(0, 300), o.closed_at ?? end]);
        moves += r.rows.length;
      }
    }
    await tx.query(`update bank_connections set orders_synced_at = $2, orders_error = null where id = $1`, [c.id, end]);
    return { moves, orders: orders.length };
  });
}

/** every company's Square stock, for the daily job and when Stock is opened */
export async function syncAllSquareStock(base: BaseDb, opts: { companyId?: string; staleMs?: number; now?: Date; api?: SquareStockApi } = {}): Promise<{ moves: number; failures: number }> {
  const conns = (await base.query<{ id: string; company_id: string }>(
    `select c.id, c.company_id from bank_connections c
      where c.provider = 'square' and c.status <> 'disconnected' and c.orders_error is distinct from 'scopes' and ($1::uuid is null or c.company_id = $1::uuid)
        and ($2::bigint is null or c.orders_synced_at is null or c.orders_synced_at < now() - make_interval(secs => $2::bigint / 1000.0))`,
    [opts.companyId ?? null, opts.staleMs ?? null])).rows;
  let moves = 0, failures = 0;
  for (const c of conns) {
    const r = await syncSquareStock(base, c.id, opts.api, opts.now).catch((e: Error) => { console.error(`square stock ${c.id}: ${e.message}`); return { skipped: "error" as const }; });
    if ("moves" in r) {
      moves += r.moves;
      if (r.moves) await stockAlertsQuietly(base, c.company_id);
    }
    else if (r.skipped === "error" || r.skipped === "needs_scopes") failures++;
  }
  return { moves, failures };
}
