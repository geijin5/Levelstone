import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { lineAmountCents, postInvoice, postPayment, invoiceStatus, type Entry } from "@/lib/ledger/post";
import { systemAccountId } from "./company";
import { UserError } from "./lists";
import { addInventoryCost } from "./inventory";
import { saleTax, taxDetails, taxPostingLines, type SaleTax } from "./sales-tax";

type Tx = Queryable;
type DbWithTx = Pick<Db, "transaction">;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const decimal4 = z.union([z.number(), z.string()]).transform((v) => String(v).trim()).refine((v) => /^-?\d*(\.\d{0,4})?$/.test(v) && v !== "" && v !== "-", "Enter a number");

// ---------------------------------------------------------------------------
// shared writes
// ---------------------------------------------------------------------------

async function insertEntries(tx: Tx, companyId: string, txnId: string, txnDate: string, entries: Entry[], lineIds: Map<number, string>) {
  for (const e of entries) {
    await tx.query(
      `insert into ledger_entries (company_id, transaction_id, transaction_line_id, account_id, txn_date, debit_cents, credit_cents, contact_id, item_id, memo, tax_rate_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [companyId, txnId, e.lineNo != null ? lineIds.get(e.lineNo) ?? null : null, e.accountId, txnDate, e.debitCents, e.creditCents, e.contactId ?? null, e.itemId ?? null, e.memo ?? null, e.taxRateId ?? null],
    );
  }
  // inventory sold or returned: its cost moves between Inventory and Cost of goods sold
  await addInventoryCost(tx, companyId, txnId, txnDate, lineIds);
}

/** recompute an invoice's open balance and status from its links (payments + credits applied) */
async function refreshInvoiceBalance(tx: Tx, invoiceId: string) {
  const r = await tx.query<{ total_cents: number; applied: number; sent_at: string | null; voided_at: string | null; status: string }>(
    `select t.total_cents, t.sent_at, t.voided_at, t.status,
            coalesce((select sum(amount_cents) from transaction_links l
                       where l.to_transaction_id = t.id and l.link_type in ('payment_application','credit_application')), 0)::bigint as applied
       from transactions t where t.id = $1`,
    [invoiceId],
  );
  const t = r.rows[0];
  if (!t || t.voided_at || t.status === "draft") return;
  const balance = t.total_cents - Number(t.applied);
  if (balance < 0) throw new UserError("More has been applied to this invoice than it is for");
  await tx.query(`update transactions set balance_cents = $2, status = $3 where id = $1`, [invoiceId, balance, invoiceStatus(t.total_cents, balance, !!t.sent_at)]);
}

function friendlyDbError(e: unknown): never {
  const msg = String((e as Error)?.message ?? e);
  if (msg.includes("books are closed")) throw new UserError("That date is in a closed period. Pick a later date.", "txnDate");
  if (msg.includes("transactions_doc_number_unique")) throw new UserError("That number is already used", "docNumber");
  throw e;
}

export type SalesLineInput = z.input<typeof salesLineInput>;
export const salesLineInput = z.object({
  itemId: z.string().uuid().nullable().optional(),
  description: z.string().max(4000).optional().nullable(),
  qty: decimal4,
  rateCents: decimal4,
  /** sales tax: left out, the line follows its product's setting */
  taxable: z.boolean().optional(),
});
export type ResolvedLine = { lineNo: number; itemId: string; incomeAccountId: string; description: string | null; qty: string; rate: string; amountCents: number; taxable: boolean };

/** typed lines → lines with their income account and rounded amount (shared by invoices, receipts, credit memos) */
export async function resolveSalesLines(tx: Tx, companyId: string, raw: z.output<typeof salesLineInput>[]): Promise<ResolvedLine[]> {
  const items = new Map(
    (await tx.query<{ id: string; income_account_id: string | null; name: string; taxable: boolean }>(`select id, income_account_id, name, taxable from items where company_id = $1`, [companyId])).rows.map((i) => [i.id, i]),
  );
  const lines = raw
    .filter((l) => l.itemId || (l.description && l.description.trim()))
    .map((l, i) => {
      const item = l.itemId ? items.get(l.itemId) : undefined;
      if (l.itemId && !item) throw new UserError(`Line ${i + 1}: that product or service no longer exists`);
      if (!item) throw new UserError(`Line ${i + 1}: choose a product or service`);
      if (!item.income_account_id) throw new UserError(`${item.name} has no income account. Edit it first.`);
      const amountCents = lineAmountCents(l.qty, l.rateCents);
      if (!Number.isSafeInteger(amountCents) || Math.abs(amountCents) > 99_999_999_999_99) throw new UserError(`Line ${i + 1}: that amount is too large`);
      return { lineNo: i + 1, itemId: item.id, incomeAccountId: item.income_account_id, description: l.description?.trim() || null, qty: l.qty, rate: l.rateCents, amountCents, taxable: l.taxable ?? item.taxable };
    });
  if (lines.length === 0) throw new UserError("Add at least one line with a product or service");
  return lines;
}

export { insertEntries, refreshInvoiceBalance, friendlyDbError };

/** the typed lines of a sales document, with their sales tax flag and the rate the document charged */
export async function insertSalesLines(tx: Tx, companyId: string, txnId: string, lines: ResolvedLine[], taxCodeId: string | null): Promise<Map<number, string>> {
  const lineIds = new Map<number, string>();
  for (const l of lines) {
    const r = await tx.query<{ id: string }>(
      `insert into transaction_lines (company_id, transaction_id, line_no, line_kind, item_id, account_id, description, qty, rate_cents, amount_cents, taxable, tax_code_id)
       values ($1,$2,$3,'item',$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [companyId, txnId, l.lineNo, l.itemId, l.incomeAccountId, l.description, l.qty, l.rate, l.amountCents, l.taxable, l.taxable ? taxCodeId : null],
    );
    lineIds.set(l.lineNo, r.rows[0].id);
  }
  return lineIds;
}

// ---------------------------------------------------------------------------
// sales tax on a document (services/sales-tax.ts)
// ---------------------------------------------------------------------------

/** left out: the customer's or company's usual rate; null: no tax */
export const taxCodeInput = { taxCodeId: z.string().uuid().nullable().optional() };

export type DocTax = SaleTax & {
  /** posting lines for postInvoice */
  posting: { lineNo: number; incomeAccountId: string; amountCents: number; description: string; taxRateId: string }[];
  /** the columns to save: tax_cents, tax_code_id, and details to merge */
  details: Record<string, unknown>;
};

/** the tax on a sale's lines after its discount, ready to post and save */
export async function docTax(tx: Tx, companyId: string, customerId: string, taxCodeId: string | null | undefined, lines: ResolvedLine[], totals?: SalesTotals): Promise<DocTax> {
  const t = await saleTax(tx, companyId, { customerId, codeId: taxCodeId, lines, discountCents: totals?.discountCents, shippingCents: totals?.shippingCents });
  return { ...t, posting: taxPostingLines(t), details: taxDetails(t) };
}

// ---------------------------------------------------------------------------
// discount and shipping (S21): below the lines, on invoices, sales receipts and estimates
// ---------------------------------------------------------------------------

/** a discount is a percent of the lines or a fixed amount; shipping is an amount added after it */
export const adjustmentsInput = {
  discountPercent: z.union([z.string(), z.number()]).nullable().optional()
    .transform((v) => (v == null || String(v).trim() === "" ? null : String(v).trim()))
    .refine((v) => v == null || (/^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100), "Enter a percent from 0 to 100"),
  discountCents: z.number().int().nonnegative("A discount can't be negative").max(99_999_999_999_99).nullable().optional(),
  shippingCents: z.number().int().nonnegative("Shipping can't be negative").max(99_999_999_999_99).nullable().optional(),
};
export type Adjustments = { discountPercent?: string | null; discountCents?: number | null; shippingCents?: number | null };
export type SalesTotals = { subtotal: number; discountCents: number; discountPercent: string | null; shippingCents: number; total: number };

/** the document's totals; a percent discount is rounded to the cent, half away from zero */
export function salesTotals(subtotal: number, a: Adjustments = {}): SalesTotals {
  const pct = a.discountPercent && Number(a.discountPercent) > 0 ? a.discountPercent : null;
  // percent ÷ 100 has at most 4 decimals, so the line maths rounds it exactly once
  const disc = pct ? lineAmountCents((Number(pct) / 100).toFixed(4), String(subtotal)) : a.discountCents ?? 0;
  if (disc > Math.max(subtotal, 0)) throw new UserError("The discount can't be more than the lines add up to", "discount");
  const shippingCents = a.shippingCents ?? 0;
  return { subtotal, discountCents: disc, discountPercent: pct, shippingCents, total: subtotal - disc + shippingCents };
}

/** finds (or makes) the income account shipping charged to customers goes to */
export async function shippingAccountId(tx: Tx, companyId: string): Promise<string> {
  const found = await tx.query<{ id: string }>(
    `select id from accounts where company_id = $1 and is_active and account_type in ('income','other_income')
        and lower(name) in ('shipping income','shipping and delivery income','shipping and delivery','shipping')
      order by lower(name) = 'shipping income' desc limit 1`,
    [companyId],
  );
  if (found.rows[0]) return found.rows[0].id;
  const made = await tx.query<{ id: string }>(
    `insert into accounts (company_id, name, number, account_type, detail_type, description)
     values ($1, 'Shipping income', null, 'income', 'other_primary_income', 'Shipping and delivery charged to customers') returning id`,
    [companyId],
  );
  return made.rows[0].id;
}

/**
 * Discount and shipping as extra posting lines: the discount debits Discounts given (a negative
 * income line), shipping credits Shipping income. Line number 0 ties them to no typed line.
 */
export async function adjustmentLines(tx: Tx, companyId: string, t: SalesTotals): Promise<{ lineNo: number; incomeAccountId: string; amountCents: number; description: string }[]> {
  const out: { lineNo: number; incomeAccountId: string; amountCents: number; description: string }[] = [];
  if (t.discountCents > 0) out.push({ lineNo: 0, incomeAccountId: await systemAccountId(tx, companyId, "sales_discounts"), amountCents: -t.discountCents, description: t.discountPercent ? `Discount ${Number(t.discountPercent)}%` : "Discount" });
  if (t.shippingCents > 0) out.push({ lineNo: 0, incomeAccountId: await shippingAccountId(tx, companyId), amountCents: t.shippingCents, description: "Shipping" });
  return out;
}

/** the discount and shipping columns to save with a document */
export const adjustmentColumns = (t: SalesTotals) => ({
  discount_cents: t.discountCents,
  discount_percent: t.discountPercent,
  details_patch: t.shippingCents ? { shipping_cents: t.shippingCents } : {},
});

// ---------------------------------------------------------------------------
// invoice (S21, F04)
// ---------------------------------------------------------------------------

export const invoiceInput = z.object({
  customerId: z.string().uuid("Choose a customer"),
  txnDate: isoDate,
  dueDate: isoDate,
  termsId: z.string().uuid().nullable().optional(),
  docNumber: z.string().trim().max(21).optional().nullable(),
  customerMemo: z.string().max(1000).optional().nullable(),
  privateNote: z.string().max(4000).optional().nullable(),
  lines: z.array(z.lazy(() => salesLineInput)).min(1, "Add at least one line").max(500, "That's too many lines"),
  /** what the document is titled for the customer (PDF, email, their link); the books treat both the same */
  docTitle: z.enum(["invoice", "statement"]).optional(),
  ...adjustmentsInput,
  ...taxCodeInput,
});
export type InvoiceInput = z.input<typeof invoiceInput>;

/**
 * Saves an invoice. A draft (opts.draft) keeps its number, customer and lines but posts nothing:
 * no ledger lines and a zero balance, so it's in no report, balance or open-invoice list until
 * it's finished (updateInvoice without "draft").
 */
export async function createInvoice(db: DbWithTx, companyId: string, raw: InvoiceInput, opts: { draft?: boolean } = {}): Promise<string> {
  const input = invoiceInput.parse(raw);
  if (input.dueDate < input.txnDate) throw new UserError("The due date can't be before the invoice date", "dueDate");
  return db.transaction(async (tx) => {
    try {
      const ar = await systemAccountId(tx, companyId, "accounts_receivable");
      const lines = await resolveSalesLines(tx, companyId, input.lines);
      const totals = salesTotals(lines.reduce((s, l) => s + l.amountCents, 0), input);
      const tax = await docTax(tx, companyId, input.customerId, input.taxCodeId, lines, totals);
      const entries = postInvoice({ arAccountId: ar, contactId: input.customerId, lines: [...lines, ...(await adjustmentLines(tx, companyId, totals)), ...tax.posting] });
      const total = totals.total + tax.cents;
      const adj = adjustmentColumns(totals);
      const docNumber = input.docNumber?.trim() || (await tx.query<{ n: string }>(`select next_doc_number($1, 'invoice') as n`, [companyId])).rows[0].n;

      const { rows } = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, doc_number, txn_date, due_date, contact_id, account_id, terms_id,
                                   subtotal_cents, total_cents, balance_cents, status, customer_memo, private_note, discount_cents, discount_percent, details, tax_cents, tax_code_id, created_by, updated_by)
         values ($1,'invoice',$2,$3,$4,$5,$6,$7,$13,$8,$11,$12,$9,$10,$14,$15,$16::jsonb,$17,$18,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, docNumber, input.txnDate, input.dueDate, input.customerId, ar, input.termsId ?? null, total, input.customerMemo || null, input.privateNote || null,
         opts.draft ? 0 : total, opts.draft ? "draft" : "open", totals.subtotal, adj.discount_cents, adj.discount_percent,
         JSON.stringify({ ...adj.details_patch, ...tax.details, ...(input.docTitle === "statement" ? { doc_title: "statement" } : {}) }), tax.cents, tax.codeId],
      );
      const id = rows[0].id;
      const lineIds = await insertSalesLines(tx, companyId, id, lines, tax.codeId);
      if (!opts.draft) await insertEntries(tx, companyId, id, input.txnDate, entries, lineIds);
      return id;
    } catch (e) {
      friendlyDbError(e);
    }
  });
}

// ---------------------------------------------------------------------------
// receive payment (S24, F06)
// ---------------------------------------------------------------------------

export const paymentInput = z.object({
  customerId: z.string().uuid("Choose a customer"),
  txnDate: isoDate,
  paymentMethodId: z.string().uuid().nullable().optional(),
  refNo: z.string().trim().max(40).optional().nullable(),
  depositToAccountId: z.string().uuid("Choose where the money went"),
  amountCents: z.number().int().positive("Enter the amount received"),
  applications: z.array(z.object({ invoiceId: z.string().uuid(), amountCents: z.number().int().nonnegative() })),
  memo: z.string().max(4000).optional().nullable(),
});
export type PaymentInput = z.input<typeof paymentInput>;

export async function createPayment(db: DbWithTx, companyId: string, raw: PaymentInput): Promise<string> {
  const input = paymentInput.parse(raw);
  const apps = input.applications.filter((a) => a.amountCents > 0);
  const applied = apps.reduce((s, a) => s + a.amountCents, 0);
  if (applied > input.amountCents) throw new UserError("You've applied more than the amount received", "amountCents");
  return db.transaction(async (tx) => {
    try {
      const ar = await systemAccountId(tx, companyId, "accounts_receivable");
      const dep = await tx.query<{ account_type: string; system_role: string | null }>(
        `select account_type, system_role from accounts where id = $1 and company_id = $2 and is_active`,
        [input.depositToAccountId, companyId],
      );
      const depAcct = dep.rows[0];
      // card payments (Stripe webhook) land in the processor's clearing account until the payout reaches the bank
      if (!depAcct || !(depAcct.account_type === "bank" || depAcct.system_role === "undeposited_funds" || depAcct.system_role === "stripe_clearing")) {
        throw new UserError("Deposit to a bank account or to Payments to deposit", "depositToAccountId");
      }
      // lock the invoices being paid so two payments can't both take the same open balance
      for (const a of apps) {
        const r = await tx.query<{ balance_cents: number; contact_id: string; doc_number: string }>(
          `select balance_cents, contact_id, doc_number from transactions
            where id = $1 and company_id = $2 and txn_type = 'invoice' and voided_at is null for update`,
          [a.invoiceId, companyId],
        );
        const inv = r.rows[0];
        if (!inv || inv.contact_id !== input.customerId) throw new UserError("One of the invoices doesn't belong to this customer");
        if (a.amountCents > inv.balance_cents) throw new UserError(`Invoice ${inv.doc_number} only has ${inv.balance_cents / 100} left to pay`);
      }
      const entries = postPayment({ arAccountId: ar, depositToAccountId: input.depositToAccountId, contactId: input.customerId, amountCents: input.amountCents });
      const status = depAcct.account_type === "bank" ? "deposited" : "open";
      const { rows } = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, doc_number, txn_date, contact_id, account_id, payment_method_id,
                                   total_cents, balance_cents, status, private_note, created_by, updated_by)
         values ($1,'payment',$2,$3,$4,$5,$6,$7,$8,$9,$10,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, input.refNo || null, input.txnDate, input.customerId, input.depositToAccountId, input.paymentMethodId ?? null,
         input.amountCents, input.amountCents - applied, status, input.memo || null],
      );
      const id = rows[0].id;
      await insertEntries(tx, companyId, id, input.txnDate, entries, new Map());
      for (const a of apps) {
        await tx.query(
          `insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'payment_application',$4)`,
          [companyId, id, a.invoiceId, a.amountCents],
        );
        await refreshInvoiceBalance(tx, a.invoiceId);
      }
      return id;
    } catch (e) {
      friendlyDbError(e);
    }
  });
}

// ---------------------------------------------------------------------------
// reads
// ---------------------------------------------------------------------------

export type SalesRow = {
  id: string;
  txn_type: "invoice" | "payment" | "sales_receipt" | "credit_memo" | "estimate";
  doc_number: string | null;
  txn_date: string;
  due_date: string | null;
  contact_id: string;
  customer: string;
  total_cents: number;
  balance_cents: number;
  status: string;
  is_overdue: boolean;
  expires_on: string | null;
  /** the customer has opened its link */
  viewed: boolean;
};

export async function listSales(
  db: Queryable,
  companyId: string,
  opts: { today: string; type?: string | null; status?: string | null; customerId?: string | null; limit?: number; from?: string | null; to?: string | null; q?: string | null },
): Promise<SalesRow[]> {
  const r = await db.query<SalesRow>(
    `select t.id, t.txn_type, t.doc_number, t.txn_date, t.due_date, t.contact_id, c.display_name as customer,
            t.total_cents, t.balance_cents,
            case when t.voided_at is not null then 'voided' else t.status end as status,
            (t.txn_type = 'invoice' and t.balance_cents > 0 and t.voided_at is null and t.due_date < $2::date) as is_overdue,
            t.expires_on::text as expires_on, t.viewed_at is not null as viewed
       from transactions t join contacts c on c.id = t.contact_id
      where t.company_id = $1 and t.txn_type in ('invoice','payment','sales_receipt','credit_memo','estimate')
        and ($3::text is null or t.txn_type = $3)
        and ($5::uuid is null or t.contact_id = $5)
        and ($4::text is null
             or ($4 = 'overdue' and t.txn_type = 'invoice' and t.balance_cents > 0 and t.voided_at is null and t.due_date < $2::date)
             or ($4 = 'open' and t.txn_type = 'invoice' and t.balance_cents > 0 and t.voided_at is null)
             or ($4 = 'paid' and t.txn_type = 'invoice' and t.status = 'paid' and t.voided_at is null)
             or ($4 = 'undeposited' and t.txn_type in ('payment','sales_receipt') and t.status = 'open' and t.voided_at is null)
             or ($4 = 'voided' and t.voided_at is not null)
             or ($4 = 'draft' and t.status = 'draft' and t.voided_at is null))
        and ($7::date is null or t.txn_date >= $7::date)
        and ($8::date is null or t.txn_date <= $8::date)
        and ($9::text is null or c.display_name ilike '%' || $9 || '%' or t.doc_number ilike $9 || '%')
      order by t.txn_date desc, t.created_at desc
      limit $6`,
    [companyId, opts.today, opts.type || null, opts.status || null, opts.customerId || null, opts.limit ?? 200, opts.from || null, opts.to || null, opts.q?.trim() || null],
  );
  return r.rows;
}

export type OpenInvoice = { id: string; doc_number: string; txn_date: string; due_date: string | null; total_cents: number; balance_cents: number };
export async function openInvoices(db: Queryable, companyId: string, customerId: string): Promise<OpenInvoice[]> {
  return (
    await db.query<OpenInvoice>(
      `select id, doc_number, txn_date, due_date, total_cents, balance_cents from transactions
        where company_id = $1 and contact_id = $2 and txn_type = 'invoice' and balance_cents > 0 and voided_at is null
        order by coalesce(due_date, txn_date), txn_date`,
      [companyId, customerId],
    )
  ).rows;
}

export type TxnDetail = {
  id: string;
  txn_type: string;
  doc_number: string | null;
  txn_date: string;
  due_date: string | null;
  status: string;
  total_cents: number;
  balance_cents: number;
  customer_memo: string | null;
  private_note: string | null;
  contact: { id: string; display_name: string; emails: string[]; billing_address: Record<string, string> };
  terms: string | null;
  account: string | null;
  lines: { line_no: number; line_kind: string; item_id: string | null; item: string | null; account_id: string | null; account: string | null; description: string | null; qty: string | null; rate_cents: string | null; amount_cents: number; taxable: boolean }[];
  terms_id: string | null;
  sent_at: string | null;
  viewed_at: string | null;
  /** the time of day, where the business is */
  viewed_time: string | null;
  payment_method: string | null;
  account_id: string | null;
  ref_no: string | null;
  /** for a refund recorded from Stripe: "refund" or "dispute" */
  stripe_source: string | null;
  bill_email: string[] | null;
  links: { id: string; txn_type: string; doc_number: string | null; txn_date: string; amount_cents: number; direction: "in" | "out"; link_type: string }[];
  is_overdue: boolean;
  /** bumped by every edit; an edit form sends it back so a save over someone else's change is refused */
  version: number;
  /** below the lines: what they add up to, the discount (and its percent, if it was one) and shipping */
  subtotal_cents: number;
  discount_cents: number;
  discount_percent: string | null;
  shipping_cents: number;
  /** sales tax charged, the rate it was charged at (null: none), and its parts by agency rate */
  tax_cents: number;
  tax_code_id: string | null;
  tax_name: string | null;
  tax_parts: { rate_id: string; name: string; percent: string; cents: number }[];
  /** an invoice titled for the customer as an invoice or a statement */
  doc_title: "invoice" | "statement";
  /** estimates */
  expires_on: string | null;
  /** an estimate the customer accepted or declined from the emailed link */
  customer_response: { answer: "accepted" | "rejected"; name: string; at: string } | null;
};

export async function getTransaction(db: Queryable, companyId: string, id: string, today: string): Promise<TxnDetail | null> {
  const h = await db.query<Omit<TxnDetail, "contact" | "lines" | "links"> & { contact_id: string; display_name: string; emails: string[]; billing_address: Record<string, string> }>(
    `select t.id, t.txn_type, t.doc_number, t.txn_date, t.due_date,
            case when t.voided_at is not null then 'voided' else t.status end as status,
            t.total_cents, t.balance_cents, t.customer_memo, t.private_note, t.version,
            t.subtotal_cents, t.discount_cents, t.discount_percent::text as discount_percent, coalesce((t.details->>'shipping_cents')::bigint, 0) as shipping_cents,
            t.tax_cents, t.tax_code_id, tc.name as tax_name, coalesce(t.details->'sales_tax'->'parts', '[]'::jsonb) as tax_parts,
            coalesce(t.details->>'doc_title', 'invoice') as doc_title, t.expires_on::text as expires_on, t.details->'customer_response' as customer_response,
            c.id as contact_id, c.display_name, c.emails, c.billing_address, te.name as terms, a.name as account,
            t.terms_id, (t.sent_at at time zone co.timezone)::date::text as sent_at, (t.viewed_at at time zone co.timezone)::date::text as viewed_at, to_char(t.viewed_at at time zone co.timezone, 'FMHH12:MI AM') as viewed_time, pm.name as payment_method, t.account_id, t.details->>'ref_no' as ref_no, t.details->>'stripe' as stripe_source, t.bill_email,
            (t.txn_type = 'invoice' and t.balance_cents > 0 and t.voided_at is null and t.due_date < $3::date) as is_overdue
       from transactions t
       left join contacts c on c.id = t.contact_id
       left join terms te on te.id = t.terms_id
       left join accounts a on a.id = t.account_id
       left join payment_methods pm on pm.id = t.payment_method_id
       left join tax_codes tc on tc.id = t.tax_code_id
       join companies co on co.id = t.company_id
      where t.company_id = $1 and t.id = $2`,
    [companyId, id, today],
  );
  const t = h.rows[0];
  if (!t) return null;
  const lines = await db.query<TxnDetail["lines"][number]>(
    `select l.line_no, l.line_kind, l.item_id, i.name as item, l.account_id, a.name as account, l.description, l.qty::text as qty, l.rate_cents::text as rate_cents, l.amount_cents, l.taxable
       from transaction_lines l left join items i on i.id = l.item_id left join accounts a on a.id = l.account_id where l.transaction_id = $1 order by l.line_no`,
    [id],
  );
  const links = await db.query<TxnDetail["links"][number]>(
    `select o.id, o.txn_type, o.doc_number, o.txn_date, l.amount_cents, 'in' as direction, l.link_type
       from transaction_links l join transactions o on o.id = l.from_transaction_id where l.to_transaction_id = $1
     union all
     select o.id, o.txn_type, o.doc_number, o.txn_date, l.amount_cents, 'out' as direction, l.link_type
       from transaction_links l join transactions o on o.id = l.to_transaction_id where l.from_transaction_id = $1
     order by txn_date`,
    [id],
  );
  const { contact_id, display_name, emails, billing_address, ...rest } = t;
  rest.subtotal_cents = Number(rest.subtotal_cents);
  rest.discount_cents = Number(rest.discount_cents);
  rest.shipping_cents = Number(rest.shipping_cents);
  rest.tax_cents = Number(rest.tax_cents);
  return { ...rest, contact: { id: contact_id, display_name: display_name ?? "", emails: emails ?? [], billing_address: billing_address ?? {} }, lines: lines.rows, links: links.rows };
}

/** money bar for the sales list (S16/S27): overdue, open, paid in the last 30 days */
export async function salesMoneyBar(db: Queryable, companyId: string, today: string) {
  const r = await db.query<{ overdue_n: number; overdue_c: number; open_n: number; open_c: number; paid_n: number; paid_c: number }>(
    `select
        count(*) filter (where txn_type = 'invoice' and balance_cents > 0 and voided_at is null and due_date < $2::date)::int as overdue_n,
        coalesce(sum(balance_cents) filter (where txn_type = 'invoice' and balance_cents > 0 and voided_at is null and due_date < $2::date), 0)::bigint as overdue_c,
        count(*) filter (where txn_type = 'invoice' and balance_cents > 0 and voided_at is null and (due_date >= $2::date or due_date is null))::int as open_n,
        coalesce(sum(balance_cents) filter (where txn_type = 'invoice' and balance_cents > 0 and voided_at is null and (due_date >= $2::date or due_date is null)), 0)::bigint as open_c,
        count(*) filter (where txn_type = 'payment' and txn_date > $2::date - 30)::int as paid_n,
        coalesce(sum(total_cents) filter (where txn_type = 'payment' and txn_date > $2::date - 30), 0)::bigint as paid_c
       from transactions where company_id = $1`,
    [companyId, today],
  );
  return r.rows[0];
}
