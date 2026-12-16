import { createHash, randomBytes } from "node:crypto";
import { assertVersion } from "./stale";
import { z } from "zod";
import { byName } from "@/lib/util/sort";
import { EXEMPTION_REASONS, type ExemptionReason } from "@/lib/tax-exemption";
import type { Db, Queryable } from "@/lib/db/core";
import { assertBalanced, autoApply, postInvoice, type Entry } from "@/lib/ledger/post";
import { systemAccountId } from "./company";
import { UserError } from "./lists";
import { closingOverride, type Override } from "./accounting";
import { adjustInventory, onHand } from "./inventory";
import { adjustmentColumns, adjustmentLines, adjustmentsInput, docTax, friendlyDbError, insertEntries, insertSalesLines, refreshInvoiceBalance, resolveSalesLines, salesLineInput, salesTotals, taxCodeInput, type ResolvedLine } from "./transactions";

export { closingOverride };
type DbWithTx = Pick<Db, "transaction">;
const noOverride: Override = async () => {};
const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const address = z.object({
  line1: z.string().trim().max(200).optional(), line2: z.string().trim().max(200).optional(), city: z.string().trim().max(100).optional(),
  region: z.string().trim().max(100).optional(), postal: z.string().trim().max(20).optional(), country: z.string().trim().max(60).optional(),
}).optional().default({});
export const emailList = z.string().max(1000).optional().transform((v, ctx) => {
  const list = (v ?? "").split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean);
  for (const e of list) if (!z.string().email().safeParse(e).success) { ctx.addIssue({ code: "custom", message: `${e} isn't a valid email` }); return z.NEVER; }
  if (list.length > 5) { ctx.addIssue({ code: "custom", message: "Up to 5 emails" }); return z.NEVER; }
  return list;
});

// ---------------------------------------------------------------------------
// customers (S16 S17 S18)
// ---------------------------------------------------------------------------

export { EXEMPTION_REASONS, type ExemptionReason };

export const customerInput = z.object({
  displayName: z.string().trim().min(1, "Enter a display name").max(200, "Keep it under 200 characters"),
  companyName: optText(200),
  givenName: optText(100),
  familyName: optText(100),
  emails: emailList,
  phone: optText(40),
  billingAddress: address,
  shippingAddress: address,
  termsId: uuid.nullable().optional().transform((v) => v ?? null),
  paymentMethodId: uuid.nullable().optional().transform((v) => v ?? null),
  notes: optText(4000),
  taxable: z.boolean().optional().default(true),
  taxExemptionReason: z.enum(Object.keys(EXEMPTION_REASONS) as [ExemptionReason]).nullable().optional(),
  taxExemptionDetails: optText(100),
}).transform((c, ctx) => {
  if (c.taxable) return { ...c, taxExemptionReason: null, taxExemptionDetails: null };
  if (!c.taxExemptionReason) { ctx.addIssue({ code: "custom", path: ["taxExemptionReason"], message: "Choose why this customer is exempt" }); return z.NEVER; }
  return c;
});
export type CustomerInput = z.input<typeof customerInput>;

function dupName(e: unknown): never {
  if (String((e as Error)?.message).includes("contacts_display_name")) throw new UserError("A customer or vendor already has that display name", "displayName");
  throw e;
}

export async function saveCustomer(db: Queryable, companyId: string, id: string | null, raw: CustomerInput): Promise<string> {
  const i = customerInput.parse(raw);
  const params = [companyId, i.displayName, i.companyName, i.givenName, i.familyName, i.emails, i.phone, JSON.stringify(i.billingAddress), JSON.stringify(i.shippingAddress), i.termsId, i.paymentMethodId, i.notes,
    i.taxable, i.taxExemptionReason ?? null, i.taxExemptionDetails ?? null];
  try {
    if (!id) {
      const r = await db.query<{ id: string }>(
        `insert into contacts (company_id, kind, display_name, company_name, given_name, family_name, emails, phone, billing_address, shipping_address, terms_id, payment_method_id, notes,
                               taxable, tax_exemption_reason, tax_exemption_details)
         values ($1,'customer',$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14,$15) returning id`,
        params,
      );
      return r.rows[0].id;
    }
    const r = await db.query<{ id: string }>(
      `update contacts set display_name = $2, company_name = $3, given_name = $4, family_name = $5, emails = $6, phone = $7,
              billing_address = $8::jsonb, shipping_address = $9::jsonb, terms_id = $10, payment_method_id = $11, notes = $12,
              taxable = $13, tax_exemption_reason = $14, tax_exemption_details = $15
        where id = $16 and company_id = $1 and kind = 'customer' returning id`,
      [...params, id],
    );
    if (r.rows.length === 0) throw new UserError("That customer no longer exists");
    return id;
  } catch (e) {
    dupName(e);
  }
}

export async function setCustomerActive(db: Queryable, companyId: string, id: string, active: boolean) {
  if (!active) {
    const open = await db.query<{ n: number }>(
      `select coalesce(sum(balance_cents),0)::bigint as n from transactions where contact_id = $1 and company_id = $2 and txn_type = 'invoice' and voided_at is null`,
      [id, companyId],
    );
    if (Number(open.rows[0].n) > 0) throw new UserError("This customer still owes you money. Settle or void their open invoices first.");
  }
  const r = await db.query(`update contacts set is_active = $3 where id = $1 and company_id = $2 and kind = 'customer' returning id`, [id, companyId, active]);
  if (r.rows.length === 0) throw new UserError("That customer no longer exists");
}

export type CustomerDetail = {
  id: string; display_name: string; company_name: string | null; given_name: string | null; family_name: string | null; emails: string[]; phone: string | null;
  billing_address: Record<string, string>; shipping_address: Record<string, string>; terms_id: string | null; terms: string | null;
  payment_method_id: string | null; notes: string | null; is_active: boolean;
  taxable: boolean; tax_exemption_reason: ExemptionReason | null; tax_exemption_details: string | null; send_reminders: boolean;
  open_cents: number; overdue_cents: number; credit_cents: number;
};

export async function getCustomer(db: Queryable, companyId: string, id: string, today: string): Promise<CustomerDetail | null> {
  const r = await db.query<CustomerDetail>(
    `select c.id, c.display_name, c.company_name, c.given_name, c.family_name, c.emails, c.phone, c.billing_address, c.shipping_address,
            c.terms_id, te.name as terms, c.payment_method_id, c.notes, c.is_active, c.taxable, c.tax_exemption_reason, c.tax_exemption_details, c.send_reminders,
            coalesce((select sum(balance_cents) from transactions t where t.contact_id = c.id and t.txn_type = 'invoice' and t.voided_at is null), 0)::bigint as open_cents,
            coalesce((select sum(balance_cents) from transactions t where t.contact_id = c.id and t.txn_type = 'invoice' and t.voided_at is null and t.due_date < $3::date), 0)::bigint as overdue_cents,
            coalesce((select sum(balance_cents) from transactions t where t.contact_id = c.id and t.txn_type in ('payment','credit_memo') and t.voided_at is null), 0)::bigint as credit_cents
       from contacts c left join terms te on te.id = c.terms_id
      where c.id = $2 and c.company_id = $1 and c.kind = 'customer'`,
    [companyId, id, today],
  );
  const c = r.rows[0];
  return c ? { ...c, open_cents: Number(c.open_cents), overdue_cents: Number(c.overdue_cents), credit_cents: Number(c.credit_cents) } : null;
}

export type CustomerTxn = { id: string; txn_type: string; doc_number: string | null; txn_date: string; due_date: string | null; total_cents: number; balance_cents: number; status: string; overdue: boolean; viewed: boolean };
export async function customerTransactions(db: Queryable, companyId: string, id: string, today: string): Promise<CustomerTxn[]> {
  const r = await db.query<CustomerTxn>(
    `select t.id, t.txn_type, t.doc_number, t.txn_date::text as txn_date, t.due_date::text as due_date, t.total_cents, t.balance_cents,
            case when t.voided_at is not null then 'voided' else t.status end as status,
            (t.txn_type = 'invoice' and t.balance_cents > 0 and t.voided_at is null and t.due_date < $3::date) as overdue, t.viewed_at is not null as viewed
       from transactions t where t.company_id = $1 and t.contact_id = $2
      order by t.txn_date desc, t.created_at desc limit 500`,
    [companyId, id, today],
  );
  return r.rows;
}

// ---------------------------------------------------------------------------
// products and services (S19 S20)
// ---------------------------------------------------------------------------

const cents4 = z.union([z.string(), z.number()]).nullable().optional().transform((v, ctx) => {
  if (v == null || v === "") return null;
  const s = String(v);
  if (!/^\d{1,13}(\.\d{1,4})?$/.test(s)) { ctx.addIssue({ code: "custom", message: "Enter a price of zero or more" }); return z.NEVER; }
  return s;
});
export const itemInput = z.object({
  itemType: z.enum(["service", "non_inventory", "inventory"], { message: "Choose a type" }),
  name: z.string().trim().min(1, "Enter a name").max(100, "Keep it under 100 characters"),
  sku: optText(100),
  salesDescription: optText(4000),
  unitPriceCents: cents4,
  incomeAccountId: uuid.nullable().optional().transform((v) => v ?? null),
  purchaseDescription: optText(4000),
  purchaseCostCents: cents4,
  expenseAccountId: uuid.nullable().optional().transform((v) => v ?? null),
  /** a new inventory item: how many you have now, and on what date */
  startQty: z.coerce.number().min(0, "Enter zero or more").max(1e9).nullable().optional().transform((v) => v ?? null),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date").nullable().optional().transform((v) => v ?? null),
  /** inventory: warn when on hand falls to this, and how many you usually order */
  reorderPoint: z.coerce.number().min(0, "Enter zero or more").max(1e9).nullable().optional().transform((v) => v ?? null),
  reorderQty: z.coerce.number().positive("Enter a quantity above zero").max(1e9).nullable().optional().transform((v) => v ?? null),
  /** sales tax is charged on it; left out, a new item is taxable and a saved one keeps its setting */
  taxable: z.boolean().optional(),
});
export type ItemInput = z.input<typeof itemInput>;

export async function saveItem(db: Db, companyId: string, id: string | null, raw: ItemInput): Promise<string> {
  const i = itemInput.parse(raw);
  const stocked = i.itemType === "inventory";
  if (stocked) {
    if (!i.incomeAccountId) throw new UserError("Choose the income account its sales go to", "incomeAccountId");
    if (!i.expenseAccountId) throw new UserError("Choose the account its cost goes to when it's sold", "expenseAccountId");
    if (i.startQty && !i.startDate) throw new UserError("Enter the date you had that many", "startDate");
  }
  if (id) {
    // stock still on hand has to be counted to zero before it stops being inventory
    const was = (await db.query<{ item_type: string }>(`select item_type from items where id = $1 and company_id = $2`, [id, companyId])).rows[0]?.item_type;
    if (was === "inventory" && !stocked && ((await onHand(db, companyId, { itemIds: [id] })).get(id) ?? 0) !== 0) {
      throw new UserError("You still have some on hand. Adjust the quantity to zero first.", "itemType");
    }
  }
  const asset = stocked ? await systemAccountId(db, companyId, "inventory_asset") : null;
  if (!i.incomeAccountId && !i.expenseAccountId) throw new UserError("Choose an income account (to sell it) or an expense account (to buy it)", "incomeAccountId");
  const accts = await db.query<{ id: string; account_type: string }>(`select id, account_type from accounts where company_id = $1 and id = any($2::uuid[]) and is_active`, [companyId, [i.incomeAccountId, i.expenseAccountId].filter(Boolean)]);
  const type = (x: string | null) => accts.rows.find((a) => a.id === x)?.account_type;
  // an item may keep the income account it already has, even one a new item couldn't choose
  // (the opening-balance service posts to Opening balance equity)
  const kept = id ? (await db.query<{ income_account_id: string | null }>(`select income_account_id from items where id = $1 and company_id = $2`, [id, companyId])).rows[0]?.income_account_id : null;
  if (i.incomeAccountId && i.incomeAccountId !== kept && !["income", "other_income"].includes(type(i.incomeAccountId) ?? "")) throw new UserError("Choose an income account", "incomeAccountId");
  if (i.expenseAccountId && !["expense", "other_expense", "cost_of_goods_sold"].includes(type(i.expenseAccountId) ?? "")) throw new UserError("Choose an expense or cost of goods sold account", "expenseAccountId");
  const params = [companyId, i.itemType, i.name, i.sku, i.salesDescription, i.unitPriceCents, i.incomeAccountId, i.purchaseDescription, i.purchaseCostCents, i.expenseAccountId, asset,
    stocked ? i.reorderPoint : null, stocked ? i.reorderQty : null, i.taxable ?? null];
  try {
    if (!id) {
      const r = await db.query<{ id: string }>(
        `insert into items (company_id, item_type, name, sku, sales_description, unit_price_cents, income_account_id, purchase_description, purchase_cost_cents, expense_account_id, asset_account_id, reorder_point, reorder_qty, taxable)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,coalesce($14::boolean, true)) returning id`,
        params,
      );
      const newId = r.rows[0].id;
      if (stocked && i.startQty) {
        try {
          await adjustInventory(db, companyId, newId, { date: i.startDate!, newQty: i.startQty, unitCostCents: i.purchaseCostCents ? Math.round(Number(i.purchaseCostCents)) : 0 }, { opening: true });
        } catch (e) {
          // don't leave the item half made
          await db.query(`delete from items where id = $1`, [newId]);
          throw e;
        }
      }
      return newId;
    }
    const r = await db.query<{ id: string }>(
      `update items set item_type = $2, name = $3, sku = $4, sales_description = $5, unit_price_cents = $6, income_account_id = $7,
              purchase_description = $8, purchase_cost_cents = $9, expense_account_id = $10, asset_account_id = coalesce($11, asset_account_id),
              reorder_point = $12, reorder_qty = $13, low_stock_alerted_at = case when reorder_point is distinct from $12 then null else low_stock_alerted_at end,
              taxable = coalesce($14::boolean, taxable)
        where id = $15 and company_id = $1 and item_type in ('service','non_inventory','inventory') returning id`,
      [...params, id],
    );
    if (r.rows.length === 0) throw new UserError("That product or service no longer exists");
    return id;
  } catch (e) {
    if (String((e as Error)?.message).includes("items_name_unique")) throw new UserError("You already have a product or service with that name", "name");
    if (String((e as Error)?.message).includes("items_sku_unique")) throw new UserError("Another product or service uses that SKU", "sku");
    throw e;
  }
}

export async function setItemActive(db: Queryable, companyId: string, id: string, active: boolean) {
  const r = await db.query(`update items set is_active = $3 where id = $1 and company_id = $2 returning id`, [id, companyId, active]);
  if (r.rows.length === 0) throw new UserError("That product or service no longer exists");
}

export type ItemFull = {
  id: string; item_type: string; name: string; sku: string | null; sales_description: string | null; unit_price_cents: string | null;
  income_account_id: string | null; income_account: string | null; purchase_description: string | null; purchase_cost_cents: string | null;
  expense_account_id: string | null; expense_account: string | null; is_active: boolean; reorder_point: string | null; reorder_qty: string | null; taxable: boolean;
};
export async function listItemsFull(db: Queryable, companyId: string, opts: { includeInactive?: boolean; q?: string } = {}): Promise<ItemFull[]> {
  const r = await db.query<ItemFull>(
    `select i.id, i.item_type, i.name, i.sku, i.sales_description, i.unit_price_cents::text as unit_price_cents, i.income_account_id, ia.name as income_account,
            i.purchase_description, i.purchase_cost_cents::text as purchase_cost_cents, i.expense_account_id, ea.name as expense_account, i.is_active,
            i.reorder_point::text as reorder_point, i.reorder_qty::text as reorder_qty, i.taxable
       from items i left join accounts ia on ia.id = i.income_account_id left join accounts ea on ea.id = i.expense_account_id
      where i.company_id = $1 and ($2 or i.is_active) and i.item_type <> 'category'
        and ($3::text is null or i.name ilike '%' || $3 || '%' or i.sku ilike '%' || $3 || '%')
      order by lower(i.name)`,
    [companyId, !!opts.includeInactive, opts.q?.trim() || null],
  );
  return r.rows.sort(byName((i) => i.name));
}

// ---------------------------------------------------------------------------
// invoice edit (S21)
// ---------------------------------------------------------------------------

export const invoiceUpdate = z.object({
  customerId: uuid,
  txnDate: isoDate,
  dueDate: isoDate,
  termsId: uuid.nullable().optional(),
  docNumber: z.string().trim().max(21).optional().nullable(),
  customerMemo: z.string().max(1000).optional().nullable(),
  privateNote: z.string().max(4000).optional().nullable(),
  lines: z.array(salesLineInput).min(1).max(500),
  /** left out, the invoice keeps the title it has */
  docTitle: z.enum(["invoice", "statement"]).optional(),
  ...adjustmentsInput,
  ...taxCodeInput,
});

async function rewriteLines(tx: Queryable, companyId: string, txnId: string, date: string, lines: ResolvedLine[], entries: Entry[], taxCodeId: string | null = null) {
  await tx.query(`delete from ledger_entries where transaction_id = $1`, [txnId]);
  await tx.query(`delete from transaction_lines where transaction_id = $1`, [txnId]);
  const lineIds = await insertSalesLines(tx, companyId, txnId, lines, taxCodeId);
  await insertEntries(tx, companyId, txnId, date, entries, lineIds);
}

/** saves a document's sales tax: its total, the rate, and the parts (details.sales_tax) */
async function saveTax(tx: Queryable, id: string, tax: { cents: number; codeId: string | null; details: Record<string, unknown> }) {
  await tx.query(`update transactions set tax_cents = $2, tax_code_id = $3, details = (details - 'sales_tax') || $4::jsonb where id = $1`, [id, tax.cents, tax.codeId, JSON.stringify(tax.details)]);
}

/**
 * change a saved invoice: its lines and postings are rewritten in one transaction.
 * A draft saved with mode "draft" stays a draft (nothing posted); saved without it, the draft is
 * finished: posted, given its balance, and from then on an ordinary invoice. A finished invoice
 * can't become a draft again.
 */
export async function updateInvoice(db: DbWithTx, companyId: string, id: string, raw: z.input<typeof invoiceUpdate>, override: Override = noOverride, version?: number | null, mode?: "draft") {
  const input = invoiceUpdate.parse(raw);
  if (input.dueDate < input.txnDate) throw new UserError("The due date can't be before the invoice date", "dueDate");
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      await assertVersion(tx, companyId, id, version);
      const cur = (await tx.query<{ contact_id: string; voided_at: string | null; doc_number: string | null; status: string; applied: number }>(
        `select contact_id, voided_at, doc_number, status,
                coalesce((select sum(amount_cents) from transaction_links l where l.to_transaction_id = t.id and l.link_type in ('payment_application','credit_application')), 0)::bigint as applied
           from transactions t where id = $1 and company_id = $2 and txn_type = 'invoice' for update`,
        [id, companyId],
      )).rows[0];
      if (!cur) throw new UserError("That invoice no longer exists");
      if (cur.voided_at) throw new UserError("A void invoice can't be changed");
      const wasDraft = cur.status === "draft";
      const stayDraft = mode === "draft";
      if (stayDraft && !wasDraft) throw new UserError("This invoice is already in your books, so it can't go back to being a draft. Void it if it shouldn't be there.");
      const applied = Number(cur.applied);
      if (applied > 0 && cur.contact_id !== input.customerId) throw new UserError("Payments are applied to this invoice, so its customer can't change", "customerId");
      const ar = await systemAccountId(tx, companyId, "accounts_receivable");
      const lines = await resolveSalesLines(tx, companyId, input.lines);
      const totals = salesTotals(lines.reduce((s, l) => s + l.amountCents, 0), input);
      const tax = await docTax(tx, companyId, input.customerId, input.taxCodeId, lines, totals);
      const total = totals.total + tax.cents;
      if (total < applied) throw new UserError(`${(applied / 100).toFixed(2)} has already been paid or credited on this invoice, so the total can't go below that`);
      const entries = postInvoice({ arAccountId: ar, contactId: input.customerId, lines: [...lines, ...(await adjustmentLines(tx, companyId, totals)), ...tax.posting] });
      const adj = adjustmentColumns(totals);
      await tx.query(
        `update transactions set doc_number = $3, txn_date = $4, due_date = $5, contact_id = $6, terms_id = $7, subtotal_cents = $13, total_cents = $8,
                balance_cents = case when $12 then 0 else $8::bigint - $11::bigint end, status = case when $12 then 'draft' when status = 'draft' then 'open' else status end,
                customer_memo = $9, private_note = $10, discount_cents = $14, discount_percent = $15, details = (details - 'shipping_cents' - (case when $17 then 'doc_title' else '' end)) || $16::jsonb,
                version = version + 1, updated_by = app_auth.uid()
          where id = $1 and company_id = $2`,
        [id, companyId, input.docNumber?.trim() || cur.doc_number, input.txnDate, input.dueDate, input.customerId, input.termsId ?? null, total, input.customerMemo || null, input.privateNote || null, applied, stayDraft,
         totals.subtotal, adj.discount_cents, adj.discount_percent,
         JSON.stringify({ ...adj.details_patch, ...(input.docTitle === "statement" ? { doc_title: "statement" } : {}) }), input.docTitle !== undefined],
      );
      await saveTax(tx, id, tax);
      await rewriteLines(tx, companyId, id, input.txnDate, lines, stayDraft ? [] : entries, tax.codeId);
      await refreshInvoiceBalance(tx, id);
    } catch (e) {
      if (e instanceof UserError) throw e;
      if (String((e as Error)?.message).includes("books are closed")) throw new UserError("That date is in a closed period. Enter the closing password to change it.", "closingPassword");
      friendlyDbError(e);
    }
  });
}

// ---------------------------------------------------------------------------
// sales receipt (S25) and credit memo (S26)
// ---------------------------------------------------------------------------

export const salesReceiptInput = z.object({
  customerId: uuid,
  txnDate: isoDate,
  docNumber: z.string().trim().max(21).optional().nullable(),
  paymentMethodId: uuid.nullable().optional(),
  refNo: optText(40),
  depositToAccountId: uuid,
  customerMemo: z.string().max(1000).optional().nullable(),
  privateNote: z.string().max(4000).optional().nullable(),
  lines: z.array(salesLineInput).min(1).max(500),
  ...adjustmentsInput,
  ...taxCodeInput,
});

async function depositAccount(tx: Queryable, companyId: string, id: string) {
  const r = await tx.query<{ account_type: string; system_role: string | null }>(`select account_type, system_role from accounts where id = $1 and company_id = $2 and is_active`, [id, companyId]);
  const a = r.rows[0];
  if (!a || !(a.account_type === "bank" || a.system_role === "undeposited_funds")) throw new UserError("Deposit to a bank account or to Payments to deposit", "depositToAccountId");
  return a;
}

/** a sale paid on the spot: money in (bank or Payments to deposit), income out; nothing owed */
export async function createSalesReceipt(db: DbWithTx, companyId: string, raw: z.input<typeof salesReceiptInput>, override: Override = noOverride): Promise<string> {
  const input = salesReceiptInput.parse(raw);
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      const dep = await depositAccount(tx, companyId, input.depositToAccountId);
      const lines = await resolveSalesLines(tx, companyId, input.lines);
      const totals = salesTotals(lines.reduce((s, l) => s + l.amountCents, 0), input);
      const tax = await docTax(tx, companyId, input.customerId, input.taxCodeId, lines, totals);
      const total = totals.total + tax.cents;
      if (total <= 0) throw new UserError("A sales receipt total must be above zero. Use a refund for money going back.");
      // same shape as an invoice, with the deposit account where A/R would be
      const entries = postInvoice({ arAccountId: input.depositToAccountId, contactId: input.customerId, lines: [...lines, ...(await adjustmentLines(tx, companyId, totals)), ...tax.posting] });
      const adj = adjustmentColumns(totals);
      const docNumber = input.docNumber?.trim() || (await tx.query<{ n: string }>(`select next_doc_number($1, 'sales_receipt') as n`, [companyId])).rows[0].n;
      const t = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, doc_number, txn_date, contact_id, account_id, payment_method_id, subtotal_cents, total_cents, balance_cents,
                                   status, customer_memo, private_note, details, discount_cents, discount_percent, created_by, updated_by)
         values ($1,'sales_receipt',$2,$3,$4,$5,$6,$12,$7,0,$8,$9,$10,$11::jsonb,$13,$14,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, docNumber, input.txnDate, input.customerId, input.depositToAccountId, input.paymentMethodId ?? null, total,
         dep.account_type === "bank" ? "deposited" : "open", input.customerMemo || null, input.privateNote || null,
         JSON.stringify({ ...(input.refNo ? { ref_no: input.refNo } : {}), ...adj.details_patch }), totals.subtotal, adj.discount_cents, adj.discount_percent],
      );
      await saveTax(tx, t.rows[0].id, tax);
      await rewriteLines(tx, companyId, t.rows[0].id, input.txnDate, lines, entries, tax.codeId);
      return t.rows[0].id;
    } catch (e) {
      if (e instanceof UserError) throw e;
      if (String((e as Error)?.message).includes("books are closed")) throw new UserError("That date is in a closed period. Enter the closing password to change it.", "closingPassword");
      friendlyDbError(e);
    }
  });
}

export const creditMemoInput = z.object({
  customerId: uuid,
  txnDate: isoDate,
  docNumber: z.string().trim().max(21).optional().nullable(),
  customerMemo: z.string().max(1000).optional().nullable(),
  privateNote: z.string().max(4000).optional().nullable(),
  lines: z.array(salesLineInput).min(1).max(500),
  /** apply the credit to the customer's open invoices now, oldest due first */
  applyNow: z.boolean().optional().default(true),
  /** the tax given back with the credit */
  ...taxCodeInput,
});

/** reduces what a customer owes: income down, A/R down. Unapplied credit stays on the customer. */
export async function createCreditMemo(db: DbWithTx, companyId: string, raw: z.input<typeof creditMemoInput>, override: Override = noOverride): Promise<string> {
  const input = creditMemoInput.parse(raw);
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      const ar = await systemAccountId(tx, companyId, "accounts_receivable");
      const lines = await resolveSalesLines(tx, companyId, input.lines);
      const subtotal = lines.reduce((s, l) => s + l.amountCents, 0);
      const tax = await docTax(tx, companyId, input.customerId, input.taxCodeId, lines);
      const total = subtotal + tax.cents;
      if (total <= 0) throw new UserError("A credit memo total must be above zero");
      // the mirror of an invoice: debit income (and the tax given back), credit A/R
      const entries = assertBalanced(postInvoice({ arAccountId: ar, contactId: input.customerId, lines: [...lines, ...tax.posting] }).map((e) => ({ ...e, debitCents: e.creditCents, creditCents: e.debitCents })));
      const docNumber = input.docNumber?.trim() || (await tx.query<{ n: string }>(`select next_doc_number($1, 'credit_memo') as n`, [companyId])).rows[0].n;
      const t = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, doc_number, txn_date, contact_id, account_id, subtotal_cents, total_cents, balance_cents,
                                   status, customer_memo, private_note, created_by, updated_by)
         values ($1,'credit_memo',$2,$3,$4,$5,$9,$6,$6,'open',$7,$8,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, docNumber, input.txnDate, input.customerId, ar, total, input.customerMemo || null, input.privateNote || null, subtotal],
      );
      const id = t.rows[0].id;
      await saveTax(tx, id, tax);
      await rewriteLines(tx, companyId, id, input.txnDate, lines, entries, tax.codeId);
      if (input.applyNow) await applyCredit(tx, companyId, id, input.customerId, total);
      return id;
    } catch (e) {
      if (e instanceof UserError) throw e;
      if (String((e as Error)?.message).includes("books are closed")) throw new UserError("That date is in a closed period. Enter the closing password to change it.", "closingPassword");
      friendlyDbError(e);
    }
  });
}

/** spread a credit over the customer's open invoices, oldest due first; what's left stays as credit */
async function applyCredit(tx: Queryable, companyId: string, creditId: string, customerId: string, amount: number) {
  const open = await tx.query<{ id: string; txn_date: string; due_date: string | null; balance_cents: number }>(
    `select id, txn_date::text as txn_date, due_date::text as due_date, balance_cents from transactions
      where company_id = $1 and contact_id = $2 and txn_type = 'invoice' and voided_at is null and balance_cents > 0 for update`,
    [companyId, customerId],
  );
  const plan = autoApply(amount, open.rows.map((r) => ({ id: r.id, txnDate: r.txn_date, dueDate: r.due_date, balanceCents: Number(r.balance_cents) })));
  let used = 0;
  for (const p of plan) {
    await tx.query(
      `insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'credit_application',$4)`,
      [companyId, creditId, p.id, p.amountCents],
    );
    await refreshInvoiceBalance(tx, p.id);
    used += p.amountCents;
  }
  await tx.query(`update transactions set balance_cents = total_cents - $2, status = case when total_cents - $2 = 0 then 'closed' else 'open' end where id = $1`, [creditId, used]);
}

/** apply a customer's unused credits (credit memos, overpayments) to their open invoices */
export async function applyOpenCredits(db: DbWithTx, companyId: string, customerId: string) {
  await db.transaction(async (tx) => {
    const credits = await tx.query<{ id: string; txn_type: string; balance_cents: number }>(
      `select id, txn_type, balance_cents from transactions where company_id = $1 and contact_id = $2 and txn_type = 'credit_memo' and voided_at is null and balance_cents > 0 order by txn_date for update`,
      [companyId, customerId],
    );
    for (const c of credits.rows) {
      const before = Number(c.balance_cents);
      const already = Number((await tx.query<{ s: number }>(`select coalesce(sum(amount_cents),0)::bigint s from transaction_links where from_transaction_id = $1 and link_type = 'credit_application'`, [c.id])).rows[0].s);
      await applyCreditTopUp(tx, companyId, c.id, customerId, before, already);
    }
  });
}
async function applyCreditTopUp(tx: Queryable, companyId: string, creditId: string, customerId: string, left: number, already: number) {
  const open = await tx.query<{ id: string; txn_date: string; due_date: string | null; balance_cents: number }>(
    `select id, txn_date::text as txn_date, due_date::text as due_date, balance_cents from transactions
      where company_id = $1 and contact_id = $2 and txn_type = 'invoice' and voided_at is null and balance_cents > 0 for update`,
    [companyId, customerId],
  );
  let used = 0;
  for (const p of autoApply(left, open.rows.map((r) => ({ id: r.id, txnDate: r.txn_date, dueDate: r.due_date, balanceCents: Number(r.balance_cents) })))) {
    await tx.query(
      `insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'credit_application',$4)
       on conflict (from_transaction_id, to_transaction_id, link_type) do update set amount_cents = transaction_links.amount_cents + excluded.amount_cents`,
      [companyId, creditId, p.id, p.amountCents],
    );
    await refreshInvoiceBalance(tx, p.id);
    used += p.amountCents;
  }
  await tx.query(`update transactions set balance_cents = total_cents - $2, status = case when total_cents - $2 = 0 then 'closed' else 'open' end where id = $1`, [creditId, already + used]);
}

// ---------------------------------------------------------------------------
// bank deposit (S37)
// ---------------------------------------------------------------------------

export type PendingDeposit = { id: string; txn_type: string; doc_number: string | null; txn_date: string; contact: string | null; method: string | null; total_cents: number };

/** payments and sales receipts sitting in Payments to deposit, not yet in a deposit */
/** payments and receipts waiting in Payments to deposit; with a deposit id, that deposit's own ones too (for editing it) */
export async function pendingDeposits(db: Queryable, companyId: string, withDeposit: string | null = null): Promise<PendingDeposit[]> {
  const r = await db.query<PendingDeposit>(
    `select t.id, t.txn_type, t.doc_number, t.txn_date::text as txn_date, c.display_name as contact, pm.name as method, t.total_cents
       from transactions t
       join accounts a on a.id = t.account_id and a.system_role = 'undeposited_funds'
       left join contacts c on c.id = t.contact_id left join payment_methods pm on pm.id = t.payment_method_id
      where t.company_id = $1 and t.txn_type in ('payment','sales_receipt') and t.voided_at is null
        and not exists (select 1 from transaction_links l where l.to_transaction_id = t.id and l.link_type = 'deposit_item' and l.from_transaction_id is distinct from $2::uuid)
      order by t.txn_date, t.created_at`,
    [companyId, withDeposit],
  );
  return r.rows.map((x) => ({ ...x, total_cents: Number(x.total_cents) }));
}

export const depositInput = z.object({
  accountId: uuid,
  txnDate: isoDate,
  memo: optText(4000),
  itemIds: z.array(uuid).min(1, "Choose at least one payment to deposit").max(500),
});

/** moves the chosen payments from Payments to deposit into a bank account, as one deposit */
export async function createDeposit(db: DbWithTx, companyId: string, raw: z.input<typeof depositInput>, override: Override = noOverride): Promise<string> {
  const input = depositInput.parse(raw);
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      const bank = await tx.query<{ account_type: string }>(`select account_type from accounts where id = $1 and company_id = $2 and is_active`, [input.accountId, companyId]);
      if (bank.rows[0]?.account_type !== "bank") throw new UserError("Choose the bank account the money went into", "accountId");
      const uf = await systemAccountId(tx, companyId, "undeposited_funds");
      const ids = [...new Set(input.itemIds)];
      const items = await tx.query<{ id: string; total_cents: number; contact_id: string | null; txn_date: string }>(
        `select t.id, t.total_cents, t.contact_id, t.txn_date::text as txn_date from transactions t
          where t.company_id = $1 and t.id = any($2::uuid[]) and t.account_id = $3 and t.voided_at is null and t.txn_type in ('payment','sales_receipt')
            and not exists (select 1 from transaction_links l where l.to_transaction_id = t.id and l.link_type = 'deposit_item')
          for update`,
        [companyId, ids, uf],
      );
      if (items.rows.length !== ids.length) throw new UserError("One of those payments was already deposited or changed. Reload and try again.");
      if (items.rows.some((i) => i.txn_date > input.txnDate)) throw new UserError("The deposit date can't be before the payments in it", "txnDate");
      const total = items.rows.reduce((s, i) => s + Number(i.total_cents), 0);
      const entries = assertBalanced([
        { accountId: input.accountId, debitCents: total, creditCents: 0 },
        ...items.rows.map((i) => ({ accountId: uf, debitCents: 0, creditCents: Number(i.total_cents), contactId: i.contact_id })),
      ]);
      const t = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, txn_date, account_id, total_cents, status, private_note, created_by, updated_by)
         values ($1,'deposit',$2,$3,$4,'closed',$5,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, input.txnDate, input.accountId, total, input.memo],
      );
      const id = t.rows[0].id;
      await insertEntries(tx, companyId, id, input.txnDate, entries, new Map());
      for (const i of items.rows) {
        await tx.query(`insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'deposit_item',$4)`, [companyId, id, i.id, i.total_cents]);
        await tx.query(`update transactions set status = 'deposited' where id = $1`, [i.id]);
      }
      return id;
    } catch (e) {
      if (e instanceof UserError) throw e;
      if (String((e as Error)?.message).includes("books are closed")) throw new UserError("That date is in a closed period. Enter the closing password to change it.", "closingPassword");
      friendlyDbError(e);
    }
  });
}

// ---------------------------------------------------------------------------
// send and the customer view (S22)
// ---------------------------------------------------------------------------

const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** a fresh link for the customer; only its hash is stored, so each send makes a new one and the old link stops working */
/** a fresh customer-link token; only its hash is stored, by storeViewToken, once the email went out */
export const newViewToken = () => randomBytes(32).toString("base64url");

/** points the invoice's customer link at this token; the previous link stops working */
export async function storeViewToken(tx: Queryable, companyId: string, txnId: string, token: string): Promise<void> {
  const r = await tx.query(`update transactions set public_token_hash = $3 where id = $1 and company_id = $2 and voided_at is null returning id`, [txnId, companyId, hashToken(token)]);
  if (r.rows.length === 0) throw new UserError("A void invoice can't be sent");
}

export const sendInput = z.object({
  to: emailList.refine((l) => l.length > 0, "Enter at least one email"),
  subject: z.string().trim().min(1, "Enter a subject").max(200),
  message: z.string().trim().max(4000).optional().default(""),
});

export type PublicDoc = {
  id: string; company_id: string; txn_type: string; doc_number: string | null; txn_date: string; due_date: string | null; terms: string | null;
  total_cents: number; balance_cents: number; status: string; voided: boolean; customer_memo: string | null;
  customer: string; customer_address: Record<string, string>; company: string; company_address: Record<string, string>; company_email: string | null; company_phone: string | null; company_logo_path: string | null;
  lines: { description: string | null; item: string | null; qty: string | null; rate_cents: string | null; amount_cents: number }[];
  paid_cents: number; timezone: string; today: string;
  /** below the lines, when there's a discount or shipping */
  subtotal_cents: number; discount_cents: number; discount_percent: string | null; shipping_cents: number;
  /** sales tax, and what to call it ("Sales tax (7.25%)") */
  tax_cents: number; tax_label: string | null;
  /** what the business titled it: an invoice or a statement */
  doc_title: "invoice" | "statement";
};

/** the customer's view, looked up by link token with the owner connection (the customer has no login) */
export async function docByToken(base: Queryable, token: string): Promise<PublicDoc | null> {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const r = await base.query<Omit<PublicDoc, "lines" | "paid_cents">>(
    `select t.id, t.company_id, t.txn_type, t.doc_number, t.txn_date::text as txn_date, t.due_date::text as due_date, te.name as terms,
            t.total_cents, t.balance_cents, t.status, t.voided_at is not null as voided, t.customer_memo,
            t.subtotal_cents, t.discount_cents, t.discount_percent::text as discount_percent, coalesce((t.details->>'shipping_cents')::bigint, 0) as shipping_cents,
            t.tax_cents, (select string_agg(p->>'name' || ' ' || (p->>'percent') || '%', ', ') from jsonb_array_elements(coalesce(t.details->'sales_tax'->'parts', '[]'::jsonb)) p) as tax_label,
            coalesce(t.details->>'doc_title', 'invoice') as doc_title,
            c.display_name as customer, c.billing_address as customer_address, co.name as company, co.address as company_address,
            co.settings->>'email' as company_email, co.settings->>'phone' as company_phone, co.logo_path as company_logo_path, co.timezone,
            (now() at time zone co.timezone)::date::text as today
       from transactions t join contacts c on c.id = t.contact_id join companies co on co.id = t.company_id left join terms te on te.id = t.terms_id
      where (t.public_token_hash = $1 or t.id = (select k.transaction_id from invoice_link_tokens k where k.token_hash = $1)) and t.txn_type = 'invoice' and t.status <> 'draft'`,
    [hashToken(token)],
  );
  const d = r.rows[0];
  if (!d) return null;
  const lines = await base.query<PublicDoc["lines"][number]>(
    `select l.description, i.name as item, l.qty::text as qty, l.rate_cents::text as rate_cents, l.amount_cents
       from transaction_lines l left join items i on i.id = l.item_id where l.transaction_id = $1 order by l.line_no`,
    [d.id],
  );
  return {
    ...d, total_cents: Number(d.total_cents), balance_cents: Number(d.balance_cents), lines: lines.rows, paid_cents: Number(d.total_cents) - Number(d.balance_cents),
    subtotal_cents: Number(d.subtotal_cents), discount_cents: Number(d.discount_cents), shipping_cents: Number(d.shipping_cents), tax_cents: Number(d.tax_cents),
  };
}

/** a messaging app or search engine fetching the link to show a preview, not the customer opening it */
export const isLinkPreview = (userAgent: string | null) =>
  /(?<!cu)bot\b|crawler|spider|preview|facebookexternalhit|whatsapp|skype|embedly|safelinks|proofpoint|mimecast|barracuda|^curl|^python|^$/i.test(userAgent ?? "");

/** first view only; the owner sees "Viewed" on the invoice */
export async function markViewed(base: Queryable, id: string) {
  await base.query(`update transactions set viewed_at = now() where id = $1 and viewed_at is null`, [id]);
}

export const fmtAddress = (a: Record<string, string> | null | undefined) =>
  !a ? [] : [a.line1, a.line2, [a.city, a.region, a.postal].filter(Boolean).join(", "), a.country].filter((x): x is string => !!x && x.trim() !== "");

// ---------------------------------------------------------------------------
// edit after saving: sales receipt (S25) and credit memo (S26)
// ---------------------------------------------------------------------------

function editFail(e: unknown): never {
  if (e instanceof UserError) throw e;
  const msg = String((e as Error)?.message);
  if (msg.includes("books are closed")) throw new UserError("That date is in a closed period. Enter the closing password to change it.", "closingPassword");
  if (msg.includes("is reconciled")) throw new UserError("This transaction is reconciled, so its date, amount and account can't change. You can still change its lines' products, descriptions and notes, or undo the reconciliation first.");
  friendlyDbError(e);
}

/**
 * change a saved sales receipt. Its amount and deposit account stay put once the money is in a bank
 * deposit or tied to a bank line (the deposit and the bank say how much arrived where).
 */
export async function updateSalesReceipt(db: DbWithTx, companyId: string, id: string, raw: z.input<typeof salesReceiptInput>, override: Override = noOverride, version?: number | null) {
  const input = salesReceiptInput.parse(raw);
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      await assertVersion(tx, companyId, id, version);
      const cur = (await tx.query<{ voided_at: string | null; total_cents: string; account_id: string; doc_number: string | null; deposited: boolean; from_bank: boolean }>(
        `select t.voided_at, t.total_cents, t.account_id, t.doc_number,
                exists (select 1 from transaction_links l join transactions d on d.id = l.from_transaction_id
                         where l.to_transaction_id = t.id and l.link_type = 'deposit_item' and d.voided_at is null) as deposited,
                exists (select 1 from bank_feed_txns f where f.company_id = t.company_id
                         and (f.resolved_transaction_id = t.id or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = f.id and m.transaction_id = t.id))) as from_bank
           from transactions t where t.id = $1 and t.company_id = $2 and t.txn_type = 'sales_receipt' for update`,
        [id, companyId],
      )).rows[0];
      if (!cur) throw new UserError("That sales receipt no longer exists");
      if (cur.voided_at) throw new UserError("A void sales receipt can't be changed");
      const dep = await depositAccount(tx, companyId, input.depositToAccountId);
      const lines = await resolveSalesLines(tx, companyId, input.lines);
      const totals = salesTotals(lines.reduce((s, l) => s + l.amountCents, 0), input);
      const tax = await docTax(tx, companyId, input.customerId, input.taxCodeId, lines, totals);
      const total = totals.total + tax.cents;
      const adj = adjustmentColumns(totals);
      if (total <= 0) throw new UserError("A sales receipt total must be above zero. Use a refund for money going back.");
      const moved = Number(cur.total_cents) !== total || cur.account_id !== input.depositToAccountId;
      if (moved && cur.deposited) throw new UserError("This money is in a bank deposit, so its amount and where it went can't change. Change the products and notes here, or take it out of the deposit first.", "lines");
      if (moved && cur.from_bank) throw new UserError("This came from a line on your bank statement, so its amount and account follow the bank. Change the products and notes here, or undo the line on Banking.", "lines");
      const entries = postInvoice({ arAccountId: input.depositToAccountId, contactId: input.customerId, lines: [...lines, ...(await adjustmentLines(tx, companyId, totals)), ...tax.posting] });
      await tx.query(
        `update transactions set doc_number = $3, txn_date = $4, contact_id = $5, account_id = $6, payment_method_id = $7, subtotal_cents = $14, total_cents = $8,
                status = case when $11::boolean then status else $9 end,
                customer_memo = $10, private_note = $12, details = (details - 'ref_no' - 'shipping_cents') || $13::jsonb,
                discount_cents = $15, discount_percent = $16, version = version + 1, updated_by = app_auth.uid()
          where id = $1 and company_id = $2`,
        [id, companyId, input.docNumber?.trim() || cur.doc_number, input.txnDate, input.customerId, input.depositToAccountId, input.paymentMethodId ?? null, total,
         dep.account_type === "bank" ? "deposited" : "open", input.customerMemo || null, cur.deposited, input.privateNote || null,
         JSON.stringify({ ...(input.refNo ? { ref_no: input.refNo } : {}), ...adj.details_patch }), totals.subtotal, adj.discount_cents, adj.discount_percent],
      );
      await saveTax(tx, id, tax);
      await rewriteLines(tx, companyId, id, input.txnDate, lines, entries, tax.codeId);
    } catch (e) {
      editFail(e);
    }
  });
}

/** change a saved credit memo. Once some of it is used on invoices, the customer stays and the total can't go below that. */
export async function updateCreditMemo(db: DbWithTx, companyId: string, id: string, raw: z.input<typeof creditMemoInput>, override: Override = noOverride, version?: number | null) {
  const input = creditMemoInput.parse(raw);
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      await assertVersion(tx, companyId, id, version);
      const cur = (await tx.query<{ voided_at: string | null; contact_id: string; doc_number: string | null; used: string; stripe: string | null }>(
        `select voided_at, contact_id, doc_number, details->>'stripe' as stripe,
                coalesce((select sum(amount_cents) from transaction_links l where l.from_transaction_id = t.id and l.link_type = 'credit_application'), 0)::bigint as used
           from transactions t where id = $1 and company_id = $2 and txn_type = 'credit_memo' for update`,
        [id, companyId],
      )).rows[0];
      if (!cur) throw new UserError("That credit memo no longer exists");
      if (cur.stripe === "dispute_write_off") throw new UserError("This write-off can’t be edited. Void it to open the invoice again, then write it off again if you need to.");
      if (cur.voided_at) throw new UserError("A void credit memo can't be changed");
      const used = Number(cur.used);
      if (used > 0 && cur.contact_id !== input.customerId) throw new UserError(`${(used / 100).toFixed(2)} of it is already used on invoices, so its customer can't change`, "customerId");
      const ar = await systemAccountId(tx, companyId, "accounts_receivable");
      const lines = await resolveSalesLines(tx, companyId, input.lines);
      const subtotal = lines.reduce((s, l) => s + l.amountCents, 0);
      const tax = await docTax(tx, companyId, input.customerId, input.taxCodeId, lines);
      const total = subtotal + tax.cents;
      if (total <= 0) throw new UserError("A credit memo total must be above zero");
      if (total < used) throw new UserError(`${(used / 100).toFixed(2)} of it is already used on invoices, so the total can't go below that`, "lines");
      const entries = assertBalanced(postInvoice({ arAccountId: ar, contactId: input.customerId, lines: [...lines, ...tax.posting] }).map((e) => ({ ...e, debitCents: e.creditCents, creditCents: e.debitCents })));
      await tx.query(
        `update transactions set doc_number = $3, txn_date = $4, contact_id = $5, subtotal_cents = $10, total_cents = $6, balance_cents = $6::bigint - $7::bigint,
                status = case when $6::bigint - $7::bigint = 0 then 'closed' else 'open' end,
                customer_memo = $8, private_note = $9, version = version + 1, updated_by = app_auth.uid()
          where id = $1 and company_id = $2`,
        [id, companyId, input.docNumber?.trim() || cur.doc_number, input.txnDate, input.customerId, total, used, input.customerMemo || null, input.privateNote || null, subtotal],
      );
      await saveTax(tx, id, tax);
      await rewriteLines(tx, companyId, id, input.txnDate, lines, entries, tax.codeId);
      if (input.applyNow && total > used) await applyCreditTopUp(tx, companyId, id, input.customerId, total - used, used);
    } catch (e) {
      editFail(e);
    }
  });
}
