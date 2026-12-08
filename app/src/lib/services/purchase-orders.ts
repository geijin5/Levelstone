import "server-only";
import { z } from "zod";
import { APP_NAME, BRAND_COLORS } from "@/lib/brand";
import type { BaseDb, Db, Queryable } from "@/lib/db/core";
import { dueDateFromTerms, lineAmountCents } from "@/lib/ledger/post";
import type { DocPdf } from "@/lib/pdf/invoice";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { getTransport, type Attachment, type Transport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { companyToday } from "./company";
import { UserError } from "./lists";
import { loadLogo } from "./logo";
import { fmtAddress, emailList } from "./sales";
import { createBill } from "./purchases";
import { getDocStyle } from "./doc-style";
import { onHand } from "./inventory";
import { yearEndRecipients } from "./year-end";

/**
 * Purchase orders and low stock.
 *
 * A purchase order is what you're asking a vendor for: it posts nothing to the books. Email it to
 * the vendor as a PDF; when the goods arrive, "Received" turns it into a bill with the same lines
 * (which is what adds the stock and the cost), linked back to the order, and closes it.
 *
 * Each inventory item can have a reorder point and a usual order quantity. The daily job emails
 * the business once when an item falls to its reorder point, and again only after it's been
 * restocked and run low again.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const qty = z.union([z.string(), z.number()]).transform((v) => String(v).trim()).refine((v) => /^\d+(\.\d{1,4})?$/.test(v) && Number(v) > 0, "Enter a quantity above zero");
const rate = z.union([z.string(), z.number()]).transform((v) => String(v).trim()).refine((v) => /^\d+(\.\d{1,4})?$/.test(v), "Enter a cost of zero or more");

export const poInput = z.object({
  vendorId: z.string().uuid("Choose a vendor"),
  txnDate: isoDate,
  expectedDate: isoDate.nullable().optional().transform((v) => v || null),
  message: z.string().trim().max(1000).optional().nullable().transform((v) => v || null),
  lines: z.array(z.object({ itemId: z.string().uuid("Choose a product"), description: z.string().trim().max(4000).optional().nullable(), qty, rateCents: rate }))
    .min(1, "Add at least one product").max(200),
});
export type PoInput = z.input<typeof poInput>;

export async function createPurchaseOrder(db: Pick<Db, "transaction">, companyId: string, raw: PoInput): Promise<string> {
  const input = poInput.parse(raw);
  if (input.expectedDate && input.expectedDate < input.txnDate) throw new UserError("The expected date can't be before the order date", "expectedDate");
  return db.transaction(async (tx) => {
    const v = (await tx.query(`select 1 from contacts where id = $1 and company_id = $2 and kind = 'vendor'`, [input.vendorId, companyId])).rows[0];
    if (!v) throw new UserError("Choose a vendor", "vendorId");
    const items = new Map((await tx.query<{ id: string; name: string; account: string | null }>(
      `select id, name, coalesce(case when item_type = 'inventory' then asset_account_id end, expense_account_id) as account from items where company_id = $1 and id = any($2::uuid[])`,
      [companyId, input.lines.map((l) => l.itemId)],
    )).rows.map((i) => [i.id, i]));
    const lines = input.lines.map((l, n) => {
      const it = items.get(l.itemId);
      if (!it) throw new UserError(`Line ${n + 1}: that product no longer exists`, "lines");
      if (!it.account) throw new UserError(`${it.name} isn't set up to be bought. Edit it and add a cost account.`, "lines");
      return { ...l, lineNo: n + 1, account: it.account, amount: lineAmountCents(l.qty, l.rateCents) };
    });
    const total = lines.reduce((s, l) => s + l.amount, 0);
    const num = (await tx.query<{ n: string }>(`select next_doc_number($1, 'purchase_order') as n`, [companyId])).rows[0].n;
    const t = await tx.query<{ id: string }>(
      `insert into transactions (company_id, txn_type, doc_number, txn_date, due_date, contact_id, subtotal_cents, total_cents, balance_cents, status, customer_memo, created_by, updated_by)
       values ($1,'purchase_order',$2,$3,$4,$5,$6,$6,0,'open',$7,app_auth.uid(),app_auth.uid()) returning id`,
      [companyId, num, input.txnDate, input.expectedDate, input.vendorId, total, input.message],
    );
    for (const l of lines) {
      await tx.query(
        `insert into transaction_lines (company_id, transaction_id, line_no, line_kind, item_id, account_id, description, qty, rate_cents, amount_cents) values ($1,$2,$3,'item',$4,$5,$6,$7,$8,$9)`,
        [companyId, t.rows[0].id, l.lineNo, l.itemId, l.account, l.description || null, l.qty, l.rateCents, l.amount],
      );
    }
    return t.rows[0].id;
  });
}

export type PoLine = { item_id: string; item: string; description: string | null; qty: string; rate_cents: string; amount_cents: number };
export type PurchaseOrder = {
  id: string; doc_number: string | null; txn_date: string; expected_date: string | null; status: "open" | "closed" | "voided"; total_cents: number; message: string | null;
  vendor: { id: string; name: string; emails: string[]; address: Record<string, string> }; lines: PoLine[]; bill_id: string | null; sent_at: string | null;
};

export async function getPurchaseOrder(db: Queryable, companyId: string, id: string): Promise<PurchaseOrder | null> {
  const t = (await db.query<Omit<PurchaseOrder, "vendor" | "lines" | "total_cents"> & { total_cents: string; vendor_id: string; vendor_name: string; emails: string[]; address: Record<string, string> }>(
    `select t.id, t.doc_number, t.txn_date::text as txn_date, t.due_date::text as expected_date, t.status, t.total_cents, t.customer_memo as message, t.sent_at::text as sent_at,
            c.id as vendor_id, c.display_name as vendor_name, c.emails, c.billing_address as address,
            (select l.to_transaction_id from transaction_links l join transactions b on b.id = l.to_transaction_id and b.voided_at is null
              where l.from_transaction_id = t.id and l.link_type = 'po_to_bill' limit 1) as bill_id
       from transactions t join contacts c on c.id = t.contact_id
      where t.id = $1 and t.company_id = $2 and t.txn_type = 'purchase_order'`,
    [id, companyId],
  )).rows[0];
  if (!t) return null;
  const lines = (await db.query<PoLine & { amount_cents: string }>(
    `select l.item_id, i.name as item, l.description, l.qty::text as qty, l.rate_cents::text as rate_cents, l.amount_cents
       from transaction_lines l join items i on i.id = l.item_id where l.transaction_id = $1 order by l.line_no`, [id],
  )).rows.map((l) => ({ ...l, amount_cents: Number(l.amount_cents) }));
  return {
    id: t.id, doc_number: t.doc_number, txn_date: t.txn_date, expected_date: t.expected_date, status: t.status, total_cents: Number(t.total_cents), message: t.message,
    sent_at: t.sent_at, bill_id: t.bill_id, vendor: { id: t.vendor_id, name: t.vendor_name, emails: t.emails ?? [], address: t.address ?? {} }, lines,
  };
}

export type PoRow = { id: string; doc_number: string | null; txn_date: string; expected_date: string | null; vendor: string; total_cents: number; status: string; lines: number };
export async function listPurchaseOrders(db: Queryable, companyId: string, which: "open" | "closed"): Promise<PoRow[]> {
  return (await db.query<PoRow & { total_cents: string }>(
    `select t.id, t.doc_number, t.txn_date::text as txn_date, t.due_date::text as expected_date, c.display_name as vendor, t.total_cents, t.status,
            (select count(*)::int from transaction_lines l where l.transaction_id = t.id) as lines
       from transactions t join contacts c on c.id = t.contact_id
      where t.company_id = $1 and t.txn_type = 'purchase_order' and (($2 = 'open' and t.status = 'open') or ($2 = 'closed' and t.status <> 'open'))
      order by t.txn_date desc, t.doc_number desc limit 500`,
    [companyId, which],
  )).rows.map((r) => ({ ...r, total_cents: Number(r.total_cents) }));
}

const money = (c: number | string) => (Number(c) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const day = (iso: string | null) => (iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : "");
const qtyText = (q: string) => String(Number(q));

export async function poPdfData(db: Queryable, companyId: string, po: PurchaseOrder): Promise<DocPdf> {
  const co = (await db.query<{ name: string; address: Record<string, string>; email: string | null; phone: string | null; logo_path: string | null }>(
    `select name, address, settings->>'email' as email, settings->>'phone' as phone, logo_path from companies where id = $1`, [companyId],
  )).rows[0];
  return {
    kind: "Purchase order",
    number: po.doc_number,
    company: { name: co.name, address: fmtAddress(co.address), email: co.email, phone: co.phone, logo: await loadLogo(co.logo_path) },
    customer: { name: po.vendor.name, address: fmtAddress(po.vendor.address) },
    partyLabel: "Vendor",
    date: day(po.txn_date),
    facts: po.expected_date ? [["Needed by", day(po.expected_date)]] : [],
    lines: po.lines.map((l) => ({ description: [l.item, l.description].filter(Boolean).join(": "), qty: qtyText(l.qty), rate: money(l.rate_cents), amount: money(l.amount_cents) })),
    total: money(po.total_cents),
    totals: [{ label: "Total", value: money(po.total_cents), strong: true }],
    message: po.message,
    status: po.status === "voided" ? "VOID" : po.status === "closed" ? "RECEIVED" : null,
    style: await getDocStyle(db, companyId),
  };
}

export const poFileName = (po: PurchaseOrder) => `Purchase-order-${po.doc_number ?? po.id.slice(0, 8)}.pdf`;
const escapeHtml = (x: string) => x.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export async function sendPurchaseOrder(db: Queryable, companyId: string, id: string, raw: { to: string; message?: string }, opts: { replyTo?: string | null; transport?: Transport; backoffMs?: number[] } = {}) {
  const to = emailList.refine((l) => l.length > 0, "Enter the vendor's email").parse(raw.to);
  const po = await getPurchaseOrder(db, companyId, id);
  if (!po || po.status === "voided") throw new UserError("That purchase order no longer exists");
  const data = await poPdfData(db, companyId, po);
  const co = data.company;
  const subject = `Purchase order ${po.doc_number ?? ""} from ${co.name}`.replace(/\s+/g, " ");
  const note = raw.message?.trim();
  const text = [note, `Please find purchase order ${po.doc_number ?? ""} attached: ${po.lines.length} item${po.lines.length === 1 ? "" : "s"}, ${money(po.total_cents)}${po.expected_date ? `, needed by ${day(po.expected_date)}` : ""}.`, "Reply to this email with any questions.", co.name].filter(Boolean).join("\n\n");
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink}">`
    + (note ? `<p>${escapeHtml(note).replace(/\n/g, "<br>")}</p>` : "")
    + `<p>Please find purchase order ${escapeHtml(po.doc_number ?? "")} attached: ${po.lines.length} item${po.lines.length === 1 ? "" : "s"}, <strong>${money(po.total_cents)}</strong>${po.expected_date ? `, needed by ${day(po.expected_date)}` : ""}.</p>`
    + `<p style="color:${BRAND_COLORS.muted}">Reply to this email with any questions.<br>${escapeHtml(co.name)}</p></div>`;
  const msg = await db.query<{ id: string }>(
    `insert into email_messages (company_id, transaction_id, kind, to_emails, subject, idempotency_key) values ($1, $2, 'purchase_order', $3, $4, $5) returning id`,
    [companyId, id, to, subject, `po:${id}:${Date.now()}`],
  );
  const attachments: Attachment[] = [{ name: poFileName(po), contentType: "application/pdf", content: await renderDocPdf(data) }];
  const d = await deliverEach(opts.transport ?? getTransport(), to, { subject, text, html, tag: "purchase_order", replyTo: co.email || opts.replyTo || undefined, fromName: `${co.name} via ${APP_NAME}`, attachments }, opts.backoffMs);
  await recordDelivery(db, msg.rows[0].id, d);
  if (!d.delivered.length) throw new UserError("The email couldn't be sent. Try again in a minute.");
  await db.query(`update transactions set sent_at = now() where id = $1 and company_id = $2`, [id, companyId]);
  return { to: d.delivered, failed: d.failed };
}

/** the goods arrived: a bill with the order's lines, dated `date`, due by the vendor's terms (or 30 days) */
export async function receivePurchaseOrder(db: Db, companyId: string, id: string, date: string): Promise<string> {
  const po = await getPurchaseOrder(db, companyId, id);
  if (!po) throw new UserError("That purchase order no longer exists");
  if (po.status !== "open") throw new UserError(po.bill_id ? "This order was already received." : "This order is closed.");
  const terms = (await db.query<{ due_days: number | null; day_of_month_due: number | null }>(
    `select t.due_days, t.day_of_month_due from contacts c join terms t on t.id = c.terms_id where c.id = $1`, [po.vendor.id],
  )).rows[0];
  const dueDate = dueDateFromTerms(date, terms ? { dueDays: terms.due_days, dayOfMonthDue: terms.day_of_month_due } : { dueDays: 30, dayOfMonthDue: null });
  const billId = await createBill(db, companyId, {
    vendorId: po.vendor.id, txnDate: date, dueDate, privateNote: `From purchase order ${po.doc_number ?? ""}`.trim(),
    lines: po.lines.map((l) => ({ kind: "item" as const, itemId: l.item_id, description: l.description, qty: l.qty, rateCents: l.rate_cents })),
  });
  await db.query(`insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1, $2, $3, 'po_to_bill', $4)`, [companyId, id, billId, po.total_cents]);
  await db.query(`update transactions set status = 'closed' where id = $1 and company_id = $2`, [id, companyId]);
  return billId;
}

/** closed without a bill (the vendor couldn't supply it, or you changed your mind) */
export async function closePurchaseOrder(db: Queryable, companyId: string, id: string): Promise<void> {
  const r = await db.query(`update transactions set status = 'closed' where id = $1 and company_id = $2 and txn_type = 'purchase_order' and status = 'open' returning id`, [id, companyId]);
  if (!r.rows.length) throw new UserError("That order is already closed.");
}

// ---------------------------------------------------------------------------------------------
// low stock
// ---------------------------------------------------------------------------------------------

export type LowItem = { id: string; name: string; qty: number; reorder_point: number; reorder_qty: number; cost_cents: string | null; vendor_id: string | null };

/** inventory at or below its reorder point, with the vendor you last bought it from */
export async function lowStock(db: Queryable, companyId: string): Promise<LowItem[]> {
  const items = (await db.query<{ id: string; name: string; reorder_point: string; reorder_qty: string | null; purchase_cost_cents: string | null; vendor_id: string | null }>(
    `select i.id, i.name, i.reorder_point::text as reorder_point, i.reorder_qty::text as reorder_qty, i.purchase_cost_cents::text as purchase_cost_cents,
            (select t.contact_id from transaction_lines l join transactions t on t.id = l.transaction_id
              where l.item_id = i.id and t.txn_type in ('bill','expense','check','cc_charge','purchase_order') and t.voided_at is null and t.contact_id is not null
              order by t.txn_date desc, t.created_at desc limit 1) as vendor_id
       from items i where i.company_id = $1 and i.item_type = 'inventory' and i.is_active and i.reorder_point is not null`,
    [companyId],
  )).rows;
  if (!items.length) return [];
  const qty = await onHand(db, companyId, { itemIds: items.map((i) => i.id) });
  return items
    .map((i) => ({ id: i.id, name: i.name, qty: qty.get(i.id) ?? 0, reorder_point: Number(i.reorder_point), reorder_qty: Number(i.reorder_qty ?? 0) || Math.max(1, Number(i.reorder_point)), cost_cents: i.purchase_cost_cents, vendor_id: i.vendor_id }))
    .filter((i) => i.qty <= i.reorder_point)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** the daily job: one email per company listing items that newly ran low */
export async function runLowStock(base: BaseDb, opts: { now?: Date; transport?: Transport; backoffMs?: number[]; appUrl?: string } = {}): Promise<{ sent: number; failures: number }> {
  const cos = (await base.query<{ company_id: string; name: string; timezone: string }>(
    `select distinct i.company_id, c.name, c.timezone from items i join companies c on c.id = i.company_id where i.item_type = 'inventory' and i.reorder_point is not null and i.is_active`,
  )).rows;
  let sent = 0, failures = 0;
  for (const c of cos) {
    try {
      const low = await lowStock(base, c.company_id);
      const lowIds = low.map((i) => i.id);
      // restocked: ready to warn again next time
      await base.query(`update items set low_stock_alerted_at = null where company_id = $1 and low_stock_alerted_at is not null and not (id = any($2::uuid[]))`, [c.company_id, lowIds]);
      const fresh = (await base.query<{ id: string }>(`select id from items where id = any($1::uuid[]) and low_stock_alerted_at is null`, [lowIds])).rows.map((r) => r.id);
      const news = low.filter((i) => fresh.includes(i.id));
      if (!news.length) continue;
      const { to } = await yearEndRecipients(base, c.company_id);
      if (!to.length) continue;
      const url = `${opts.appUrl ?? process.env.APP_URL ?? ""}/expenses/purchase-orders`;
      const list = news.map((i) => `${i.name}: ${i.qty.toLocaleString("en-US", { maximumFractionDigits: 4 })} on hand (reorder at ${i.reorder_point.toLocaleString("en-US", { maximumFractionDigits: 4 })})`);
      const subject = `${c.name}: ${news.length === 1 ? `${news[0].name} is` : `${news.length} products are`} running low`;
      const text = [`These are at or below their reorder point (${companyToday(c, opts.now)}):`, list.map((l) => `- ${l}`).join("\n"), `Order more: ${url}`].join("\n\n");
      const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink}"><p>These are at or below their reorder point:</p><ul>${list.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul><p><a href="${escapeHtml(url)}" style="color:${BRAND_COLORS.accent}">Order more</a></p></div>`;
      const msg = await base.query<{ id: string }>(
        `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'low_stock', $2, $3, $4) on conflict (idempotency_key) do nothing returning id`,
        [c.company_id, to, subject, `low-stock:${c.company_id}:${companyToday(c, opts.now)}:${news.map((i) => i.id).sort().join(",").slice(0, 300)}`],
      );
      if (!msg.rows.length) continue;
      const d = await deliverEach(opts.transport ?? getTransport(), to, { subject, text, html, tag: "low_stock" }, opts.backoffMs);
      await recordDelivery(base, msg.rows[0].id, d);
      if (d.delivered.length) {
        await base.query(`update items set low_stock_alerted_at = now() where id = any($1::uuid[])`, [news.map((i) => i.id)]);
        sent++;
      } else failures++;
    } catch (e) {
      failures++;
      console.error(`low stock for ${c.company_id} failed: ${(e as Error).message}`);
    }
  }
  return { sent, failures };
}

export async function setReorder(db: Queryable, companyId: string, itemId: string, point: number | null, orderQty: number | null) {
  if (point != null && (!Number.isFinite(point) || point < 0)) throw new UserError("Enter zero or more", "reorderPoint");
  if (orderQty != null && (!Number.isFinite(orderQty) || orderQty <= 0)) throw new UserError("Enter a quantity above zero", "reorderQty");
  await db.query(`update items set reorder_point = $3, reorder_qty = $4, low_stock_alerted_at = null where id = $1 and company_id = $2`, [itemId, companyId, point, orderQty]);
}
