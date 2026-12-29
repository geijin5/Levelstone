import "server-only";
import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { createInvoice } from "./transactions";
import { saveCustomer } from "./sales";
import { onHandAt } from "./stock";
import { UserError } from "./lists";

/**
 * Catering and party orders: an ice cream social, a big tea order. Each has the event, what the
 * customer is charged (products and services, so it invoices like anything else), and the stock it
 * takes. The deposit is an invoice the customer pays from its link; the final invoice is the order
 * with the deposit taken off. The stock it needs shows against what's on hand at its shop.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date");
const dollars = z.union([z.string(), z.number()]).transform((v) => String(v).replace(/[$,\s]/g, "")).pipe(z.string().regex(/^\d*(\.\d{0,2})?$/, "Enter an amount like 150.00"))
  .transform((v) => (v === "" ? 0 : Math.round(Number(v) * 100)));

export const orderInput = z.object({
  customerId: z.string().uuid().nullable().optional(),
  newCustomer: z.object({
    name: z.string().trim().min(1, "Enter the customer’s name").max(100),
    email: z.string().trim().toLowerCase().max(254).email("Enter a valid email").or(z.literal("")).optional(),
    phone: z.string().trim().max(40).optional(),
  }).nullable().optional(),
  locationId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1, "Give it a name, like Smith birthday party").max(120),
  eventDate: isoDate,
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time").or(z.literal("")).optional(),
  place: z.string().trim().max(300).optional(),
  guests: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().int().min(1).max(100000).nullable()).optional(),
  notes: z.string().trim().max(4000).optional(),
  deposit: dollars.optional(),
  /** a reminder email to the customer the day before */
  remindCustomer: z.boolean().default(true),
  lines: z.array(z.object({
    itemId: z.string().uuid("Choose a product or service"),
    description: z.string().trim().max(300).optional(),
    qty: z.coerce.number({ message: "Enter how many" }).positive("Enter how many").max(1e7),
    rate: dollars,
  })).max(100),
  stock: z.array(z.object({ stockItemId: z.string().uuid(), qty: z.coerce.number().positive("Enter how many").max(1e7) })).max(100).default([]),
  /** booked from a request on the website's form */
  requestId: z.string().uuid().nullable().optional(),
}).refine((v) => v.customerId || v.newCustomer, { message: "Choose a customer, or add a new one", path: ["customerId"] });

export async function saveOrder(db: Pick<Db, "transaction">, companyId: string, userId: string, id: string | null, raw: z.input<typeof orderInput>): Promise<string> {
  const v = orderInput.parse(raw);
  return db.transaction(async (tx) => {
    let customerId = v.customerId ?? null;
    if (!customerId && v.newCustomer) {
      customerId = await saveCustomer(tx, companyId, null, { displayName: v.newCustomer.name, emails: v.newCustomer.email || "", phone: v.newCustomer.phone || null });
    }
    if (!(await tx.query(`select 1 from contacts where id = $1 and company_id = $2 and kind = 'customer'`, [customerId, companyId])).rows.length) throw new UserError("Choose a customer", "customerId");
    if (v.locationId && !(await tx.query(`select 1 from locations where id = $1 and company_id = $2`, [v.locationId, companyId])).rows.length) throw new UserError("Choose a shop", "locationId");
    const items = new Set((await tx.query<{ id: string }>(`select id from items where company_id = $1 and id = any($2::uuid[])`, [companyId, v.lines.map((l) => l.itemId)])).rows.map((r) => r.id));
    if (v.lines.some((l) => !items.has(l.itemId))) throw new UserError("A product on this order no longer exists");
    const stock = new Set((await tx.query<{ id: string }>(`select id from stock_items where company_id = $1 and id = any($2::uuid[])`, [companyId, v.stock.map((s) => s.stockItemId)])).rows.map((r) => r.id));
    if (v.stock.some((s) => !stock.has(s.stockItemId))) throw new UserError("A stock item on this order no longer exists");
    const vals = [customerId, v.locationId ?? null, v.title, v.eventDate, v.startTime || null, v.place || null, v.guests ?? null, v.notes || null, v.deposit ?? 0, v.remindCustomer];
    if (id) {
      const r = await tx.query(
        `update catering_orders set customer_id = $3, location_id = $4, title = $5, event_date = $6, start_time = $7, place = $8, guests = $9, notes = $10, deposit_cents = $11, remind_customer = $12,
                team_reminded_on = case when event_date = $6::date then team_reminded_on end, customer_reminded_on = case when event_date = $6::date then customer_reminded_on end, updated_at = now()
          where id = $1 and company_id = $2 returning id`, [id, companyId, ...vals]);
      if (!r.rows.length) throw new UserError("That order no longer exists");
      await tx.query(`delete from catering_lines where order_id = $1`, [id]);
      await tx.query(`delete from catering_stock where order_id = $1`, [id]);
    } else {
      id = (await tx.query<{ id: string }>(
        `insert into catering_orders (company_id, customer_id, location_id, title, event_date, start_time, place, guests, notes, deposit_cents, remind_customer, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`, [companyId, ...vals, userId])).rows[0].id;
      if (v.requestId) {
        const r = await tx.query(`update catering_requests set status = 'booked', order_id = $3 where id = $1 and company_id = $2 and status <> 'booked' returning id`, [v.requestId, companyId, id]);
        if (!r.rows.length) throw new UserError("That request was already booked");
        await tx.query(`update catering_orders set request_id = $2 where id = $1`, [id, v.requestId]);
      }
    }
    for (const [i, l] of v.lines.entries())
      await tx.query(`insert into catering_lines (order_id, company_id, item_id, description, qty, rate_cents, position) values ($1,$2,$3,$4,$5,$6,$7)`,
        [id, companyId, l.itemId, l.description || null, l.qty, l.rate, i]);
    const merged = new Map<string, number>();
    for (const s of v.stock) merged.set(s.stockItemId, (merged.get(s.stockItemId) ?? 0) + s.qty);
    for (const [sid, qty] of merged) await tx.query(`insert into catering_stock (order_id, stock_item_id, company_id, qty) values ($1,$2,$3,$4)`, [id, sid, companyId, qty]);
    return id!;
  });
}

type Inv = { id: string; doc_number: string | null; total_cents: number; balance_cents: number; voided: boolean; draft: boolean } | null;
export type Order = {
  id: string; title: string; event_date: string; start_time: string | null; place: string | null; guests: number | null; notes: string | null; status: "open" | "done" | "cancelled";
  customer_id: string; customer: string; customer_email: string | null; location_id: string | null; location: string | null;
  deposit_cents: number; total_cents: number; remind_customer: boolean; customer_reminded_on: string | null;
  lines: { item_id: string; item: string; description: string | null; qty: number; rate_cents: number; amount_cents: number }[];
  stock: { stock_item_id: string; name: string; unit: string; qty: number; on_hand: number }[];
  deposit_invoice: Inv; final_invoice: Inv;
};

async function invoice(db: Queryable, id: string | null): Promise<Inv> {
  if (!id) return null;
  const r = (await db.query<{ id: string; doc_number: string | null; total_cents: string; balance_cents: string; voided: boolean; draft: boolean }>(
    `select id, doc_number, total_cents::text, balance_cents::text, voided_at is not null as voided, status = 'draft' as draft from transactions where id = $1`, [id])).rows[0];
  return r ? { ...r, total_cents: Number(r.total_cents), balance_cents: Number(r.balance_cents) } : null;
}

export async function getOrder(db: Queryable, companyId: string, id: string): Promise<Order | null> {
  const o = (await db.query<Omit<Order, "lines" | "stock" | "deposit_invoice" | "final_invoice" | "total_cents" | "deposit_cents"> & { deposit_cents: string; deposit_invoice_id: string | null; final_invoice_id: string | null }>(
    `select o.id, o.title, o.event_date::text, to_char(o.start_time, 'HH24:MI') as start_time, o.place, o.guests, o.notes, o.status, o.customer_id, c.display_name as customer, c.emails[1] as customer_email,
            o.location_id, l.name as location, o.deposit_cents::text, o.deposit_invoice_id, o.final_invoice_id, o.remind_customer, o.customer_reminded_on::text
       from catering_orders o join contacts c on c.id = o.customer_id left join locations l on l.id = o.location_id where o.id = $1 and o.company_id = $2`, [id, companyId])).rows[0];
  if (!o) return null;
  const lines = (await db.query<{ item_id: string; item: string; description: string | null; qty: string; rate_cents: string }>(
    `select x.item_id, i.name as item, x.description, x.qty::text, x.rate_cents::text from catering_lines x join items i on i.id = x.item_id where x.order_id = $1 order by x.position`, [id])).rows
    .map((l) => ({ ...l, qty: Number(l.qty), rate_cents: Number(l.rate_cents), amount_cents: Math.round(Number(l.qty) * Number(l.rate_cents)) }));
  const st = (await db.query<{ stock_item_id: string; name: string; unit: string; qty: string }>(
    `select s.stock_item_id, i.name, i.unit, s.qty::text from catering_stock s join stock_items i on i.id = s.stock_item_id where s.order_id = $1 order by lower(i.name)`, [id])).rows;
  const have = await onHandAt(db, companyId, st.map((s) => s.stock_item_id), o.location_id);
  return {
    ...o, deposit_cents: Number(o.deposit_cents), lines, total_cents: lines.reduce((x, l) => x + l.amount_cents, 0),
    stock: st.map((s) => ({ ...s, qty: Number(s.qty), on_hand: have.get(s.stock_item_id) ?? 0 })),
    deposit_invoice: await invoice(db, o.deposit_invoice_id), final_invoice: await invoice(db, o.final_invoice_id),
  };
}

export type OrderRow = { id: string; title: string; event_date: string; start_time: string | null; customer: string; location: string | null; guests: number | null; status: string; total_cents: number; deposit_cents: number; deposit: "none" | "to_send" | "owed" | "paid"; final: "none" | "owed" | "paid" };
export async function listOrders(db: Queryable, companyId: string, a: { from?: string; to?: string; status?: "open" | "all" } = {}): Promise<OrderRow[]> {
  const rows = (await db.query<Omit<OrderRow, "deposit" | "final" | "total_cents" | "deposit_cents"> & { total_cents: string; deposit_cents: string; dep_balance: string | null; dep_live: boolean | null; fin_balance: string | null; fin_live: boolean | null }>(
    `select o.id, o.title, o.event_date::text, to_char(o.start_time, 'HH24:MI') as start_time, c.display_name as customer, l.name as location, o.guests, o.status, o.deposit_cents::text,
            coalesce((select round(sum(x.qty * x.rate_cents)) from catering_lines x where x.order_id = o.id), 0)::text as total_cents,
            d.balance_cents::text as dep_balance, (d.id is not null and d.voided_at is null) as dep_live, f.balance_cents::text as fin_balance, (f.id is not null and f.voided_at is null) as fin_live
       from catering_orders o join contacts c on c.id = o.customer_id left join locations l on l.id = o.location_id
       left join transactions d on d.id = o.deposit_invoice_id left join transactions f on f.id = o.final_invoice_id
      where o.company_id = $1 and ($2::date is null or o.event_date >= $2) and ($3::date is null or o.event_date <= $3) and ($4 = 'all' or o.status <> 'cancelled')
      order by o.event_date, o.start_time nulls last`, [companyId, a.from ?? null, a.to ?? null, a.status ?? "open"])).rows;
  return rows.map(({ dep_balance, dep_live, fin_balance, fin_live, ...r }) => ({
    ...r, total_cents: Number(r.total_cents), deposit_cents: Number(r.deposit_cents),
    deposit: !Number(r.deposit_cents) ? "none" : !dep_live ? "to_send" : Number(dep_balance) > 0 ? "owed" : "paid",
    final: !fin_live ? "none" : Number(fin_balance) > 0 ? "owed" : "paid",
  }));
}

const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** the deposit as an invoice, due in a week (or by the event, if that's sooner) */
export async function makeDepositInvoice(db: Db, companyId: string, orderId: string, today: string): Promise<string> {
  const o = await getOrder(db, companyId, orderId);
  if (!o) throw new UserError("That order no longer exists");
  if (o.status !== "open") throw new UserError("This order is closed");
  if (!o.deposit_cents) throw new UserError("Set a deposit amount first", "deposit");
  if (o.deposit_invoice && !o.deposit_invoice.voided) throw new UserError("The deposit invoice is already made");
  if (!o.lines.length) throw new UserError("Add what you’re charging for first");
  if (o.deposit_cents > o.total_cents) throw new UserError("The deposit is more than the order’s total", "deposit");
  const due = addDays(today, 7) < o.event_date ? addDays(today, 7) : o.event_date < today ? today : o.event_date;
  const id = await createInvoice(db, companyId, {
    customerId: o.customer_id, txnDate: today, dueDate: due,
    customerMemo: `Deposit to book ${o.title} on ${o.event_date}. The rest is invoiced after the event.`,
    lines: [{ itemId: o.lines[0].item_id, description: `Deposit: ${o.title}, ${o.event_date}`, qty: "1", rateCents: String(o.deposit_cents), taxable: false }],
  });
  await db.query(`update catering_orders set deposit_invoice_id = $3, updated_at = now() where id = $1 and company_id = $2`, [orderId, companyId, id]);
  return id;
}

/** the order as an invoice, with a deposit invoice's amount taken off */
export async function makeFinalInvoice(db: Db, companyId: string, orderId: string, today: string): Promise<string> {
  const o = await getOrder(db, companyId, orderId);
  if (!o) throw new UserError("That order no longer exists");
  if (o.status === "cancelled") throw new UserError("This order is cancelled");
  if (o.final_invoice && !o.final_invoice.voided) throw new UserError("The final invoice is already made");
  if (!o.lines.length) throw new UserError("Add what you’re charging for first");
  const dep = o.deposit_invoice && !o.deposit_invoice.voided ? o.deposit_invoice : null;
  const lines = o.lines.map((l) => ({ itemId: l.item_id, description: l.description ?? undefined, qty: String(l.qty), rateCents: String(l.rate_cents) }));
  if (dep) lines.push({ itemId: o.lines[0].item_id, description: `Less deposit (invoice ${dep.doc_number ?? ""})`.replace(" ()", ""), qty: "1", rateCents: String(-dep.total_cents), taxable: false } as never);
  const id = await createInvoice(db, companyId, {
    customerId: o.customer_id, txnDate: today, dueDate: o.event_date > today ? o.event_date : addDays(today, 14),
    customerMemo: `${o.title}, ${o.event_date}${o.guests ? `, ${o.guests} guests` : ""}.`, lines,
  });
  await db.query(`update catering_orders set final_invoice_id = $3, status = 'done', updated_at = now() where id = $1 and company_id = $2`, [orderId, companyId, id]);
  return id;
}

export async function setOrderStatus(db: Queryable, companyId: string, id: string, status: "open" | "cancelled"): Promise<void> {
  await db.query(`update catering_orders set status = $3, updated_at = now() where id = $1 and company_id = $2`, [id, companyId, status]);
}

export type StockNeed = { stock_item_id: string; name: string; unit: string; location_id: string | null; location: string | null; needed: number; on_hand: number; short: number; orders: number };
/** stock the open orders in the coming days need, against what each shop has */
export async function upcomingStockNeeds(db: Queryable, companyId: string, a: { from: string; to: string }): Promise<StockNeed[]> {
  const rows = (await db.query<{ stock_item_id: string; name: string; unit: string; location_id: string | null; location: string | null; needed: string; orders: number }>(
    `select s.stock_item_id, i.name, i.unit, o.location_id, l.name as location, sum(s.qty)::text as needed, count(distinct o.id)::int as orders
       from catering_stock s join catering_orders o on o.id = s.order_id join stock_items i on i.id = s.stock_item_id left join locations l on l.id = o.location_id
      where o.company_id = $1 and o.status = 'open' and o.event_date between $2 and $3
      group by s.stock_item_id, i.name, i.unit, o.location_id, l.name order by lower(i.name)`, [companyId, a.from, a.to])).rows;
  const out: StockNeed[] = [];
  for (const r of rows) {
    const have = (await onHandAt(db, companyId, [r.stock_item_id], r.location_id)).get(r.stock_item_id) ?? 0;
    const needed = Number(r.needed);
    out.push({ ...r, needed, on_hand: have, short: Math.max(0, Math.round((needed - have) * 1000) / 1000) });
  }
  return out;
}
