import { createHash } from "node:crypto";
import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { dueDateFromTerms } from "@/lib/ledger/post";
import { assertVersion } from "./stale";
import { UserError } from "./lists";
import { adjustmentColumns, adjustmentsInput, createInvoice, docTax, friendlyDbError, insertSalesLines, resolveSalesLines, salesLineInput, salesTotals, taxCodeInput, type ResolvedLine } from "./transactions";
import type { PublicDoc } from "./sales";

/**
 * Estimates (S23, F07): a quote that puts nothing in the books. It's Pending until the customer
 * (from the emailed link) or you mark it Accepted or Declined. Convert to invoice copies its lines,
 * discount, shipping and message onto a new invoice dated today, links the two, and closes the
 * estimate. If that invoice is voided or deleted, the estimate is Accepted again.
 */

type DbWithTx = Pick<Db, "transaction">;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");

export const estimateInput = z.object({
  customerId: z.string().uuid("Choose a customer"),
  txnDate: isoDate,
  expiresOn: isoDate.nullable().optional(),
  docNumber: z.string().trim().max(21).optional().nullable(),
  customerMemo: z.string().max(1000).optional().nullable(),
  privateNote: z.string().max(4000).optional().nullable(),
  lines: z.array(salesLineInput).min(1, "Add at least one line").max(500, "That's too many lines"),
  ...adjustmentsInput,
  ...taxCodeInput,
});
export type EstimateInput = z.input<typeof estimateInput>;

/** what a saved estimate's status means on screen */
export const ESTIMATE_STATUS: Record<string, string> = { pending: "Pending", accepted: "Accepted", rejected: "Declined", closed: "Converted", voided: "Void" };

/** an estimate's lines and its sales tax (shown, never posted: an estimate is in no report) */
async function writeLines(tx: Queryable, companyId: string, id: string, lines: ResolvedLine[], taxCodeId: string | null) {
  await tx.query(`delete from transaction_lines where transaction_id = $1`, [id]);
  await insertSalesLines(tx, companyId, id, lines, taxCodeId);
}

export async function createEstimate(db: DbWithTx, companyId: string, raw: EstimateInput): Promise<string> {
  const input = estimateInput.parse(raw);
  if (input.expiresOn && input.expiresOn < input.txnDate) throw new UserError("The expiry date can't be before the estimate date", "expiresOn");
  return db.transaction(async (tx) => {
    try {
      const lines = await resolveSalesLines(tx, companyId, input.lines);
      const totals = salesTotals(lines.reduce((s, l) => s + l.amountCents, 0), input);
      const tax = await docTax(tx, companyId, input.customerId, input.taxCodeId, lines, totals);
      const adj = adjustmentColumns(totals);
      const docNumber = input.docNumber?.trim() || (await tx.query<{ n: string }>(`select next_doc_number($1, 'estimate') as n`, [companyId])).rows[0].n;
      const r = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, doc_number, txn_date, expires_on, contact_id, subtotal_cents, discount_cents, discount_percent, total_cents,
                                   balance_cents, status, customer_memo, private_note, details, tax_cents, tax_code_id, created_by, updated_by)
         values ($1,'estimate',$2,$3,$4,$5,$6,$7,$8,$9,0,'pending',$10,$11,$12::jsonb,$13,$14,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, docNumber, input.txnDate, input.expiresOn ?? null, input.customerId, totals.subtotal, adj.discount_cents, adj.discount_percent, totals.total + tax.cents,
         input.customerMemo || null, input.privateNote || null, JSON.stringify({ ...adj.details_patch, ...tax.details }), tax.cents, tax.codeId],
      );
      await writeLines(tx, companyId, r.rows[0].id, lines, tax.codeId);
      return r.rows[0].id;
    } catch (e) {
      if (e instanceof UserError) throw e;
      friendlyDbError(e);
    }
  });
}

export async function updateEstimate(db: DbWithTx, companyId: string, id: string, raw: EstimateInput, version?: number | null) {
  const input = estimateInput.parse(raw);
  if (input.expiresOn && input.expiresOn < input.txnDate) throw new UserError("The expiry date can't be before the estimate date", "expiresOn");
  await db.transaction(async (tx) => {
    try {
      await assertVersion(tx, companyId, id, version);
      const cur = (await tx.query<{ status: string; voided_at: string | null; doc_number: string | null }>(
        `select status, voided_at, doc_number from transactions where id = $1 and company_id = $2 and txn_type = 'estimate' for update`, [id, companyId],
      )).rows[0];
      if (!cur) throw new UserError("That estimate no longer exists");
      if (cur.voided_at) throw new UserError("A void estimate can't be changed");
      if (cur.status === "closed") throw new UserError("This estimate is already an invoice. Change the invoice instead.");
      const lines = await resolveSalesLines(tx, companyId, input.lines);
      const totals = salesTotals(lines.reduce((s, l) => s + l.amountCents, 0), input);
      const tax = await docTax(tx, companyId, input.customerId, input.taxCodeId, lines, totals);
      await writeLines(tx, companyId, id, lines, tax.codeId);
      const adj = adjustmentColumns(totals);
      await tx.query(
        `update transactions set doc_number = $3, txn_date = $4, expires_on = $5, contact_id = $6, subtotal_cents = $7, discount_cents = $8, discount_percent = $9,
                total_cents = $10, customer_memo = $11, private_note = $12, details = (details - 'shipping_cents' - 'sales_tax') || $13::jsonb,
                tax_cents = $14, tax_code_id = $15, version = version + 1, updated_by = app_auth.uid()
          where id = $1 and company_id = $2`,
        [id, companyId, input.docNumber?.trim() || cur.doc_number, input.txnDate, input.expiresOn ?? null, input.customerId, totals.subtotal, adj.discount_cents,
         adj.discount_percent, totals.total + tax.cents, input.customerMemo || null, input.privateNote || null, JSON.stringify({ ...adj.details_patch, ...tax.details }), tax.cents, tax.codeId],
      );
    } catch (e) {
      if (e instanceof UserError) throw e;
      friendlyDbError(e);
    }
  });
}

/** you mark it: accepted, declined, or back to pending */
export async function setEstimateStatus(db: Queryable, companyId: string, id: string, status: "pending" | "accepted" | "rejected") {
  const r = await db.query<{ status: string; voided: boolean }>(
    `select status, voided_at is not null as voided from transactions where id = $1 and company_id = $2 and txn_type = 'estimate'`, [id, companyId],
  );
  const cur = r.rows[0];
  if (!cur) throw new UserError("That estimate no longer exists");
  if (cur.voided) throw new UserError("A void estimate can't change");
  if (cur.status === "closed") throw new UserError("This estimate is already an invoice");
  await db.query(
    `update transactions set status = $3, details = details - 'customer_response' || $4::jsonb, version = version + 1, updated_by = app_auth.uid()
      where id = $1 and company_id = $2`,
    [id, companyId, status, JSON.stringify(status === "pending" ? {} : { decided_at: new Date().toISOString() })],
  );
}

/**
 * Convert to invoice: a new invoice dated `today` with the estimate's lines, discount, shipping and
 * message, due by the customer's terms (or the business's Net 30, or today). Returns the invoice.
 */
export async function convertEstimate(db: DbWithTx, companyId: string, id: string, today: string): Promise<string> {
  return db.transaction(async (tx) => {
    const e = (await tx.query<{ contact_id: string; status: string; voided_at: string | null; customer_memo: string | null; discount_cents: string; discount_percent: string | null; shipping: string | null; doc_number: string | null; tax_code_id: string | null }>(
      `select contact_id, status, voided_at, customer_memo, discount_cents, discount_percent::text, details->>'shipping_cents' as shipping, doc_number, tax_code_id
         from transactions where id = $1 and company_id = $2 and txn_type = 'estimate' for update`,
      [id, companyId],
    )).rows[0];
    if (!e) throw new UserError("That estimate no longer exists");
    if (e.voided_at) throw new UserError("A void estimate can't become an invoice");
    if (e.status === "closed") throw new UserError("This estimate is already an invoice");
    if (e.status === "rejected") throw new UserError("This estimate was declined. Mark it accepted first if the customer changed their mind.");
    const lines = (await tx.query<{ item_id: string; description: string | null; qty: string; rate_cents: string; taxable: boolean }>(
      `select item_id, description, qty::text, rate_cents::text, taxable from transaction_lines where transaction_id = $1 and line_kind = 'item' order by line_no`, [id],
    )).rows;
    const terms = (await tx.query<{ id: string; due_days: number | null; day_of_month_due: number | null }>(
      `select te.id, te.due_days, te.day_of_month_due from terms te
        where te.company_id = $1 and te.is_active and (te.id = (select terms_id from contacts where id = $2) or te.name = 'Net 30')
        order by te.id = (select terms_id from contacts where id = $2) desc nulls last limit 1`,
      [companyId, e.contact_id],
    )).rows[0];
    const due = terms ? dueDateFromTerms(today, { dueDays: terms.due_days, dayOfMonthDue: terms.day_of_month_due }) : today;
    const invoiceId = await createInvoice({ transaction: (fn) => fn(tx) }, companyId, {
      customerId: e.contact_id, txnDate: today, dueDate: due, termsId: terms?.id ?? null, customerMemo: e.customer_memo,
      privateNote: e.doc_number ? `From estimate ${e.doc_number}` : "From an estimate",
      lines: lines.map((l) => ({ itemId: l.item_id, description: l.description, qty: l.qty, rateCents: l.rate_cents, taxable: l.taxable })),
      discountPercent: e.discount_percent, discountCents: e.discount_percent ? null : Number(e.discount_cents), shippingCents: e.shipping ? Number(e.shipping) : null,
      // the estimate's rate, at today's percent; an estimate with no tax makes an invoice with none
      taxCodeId: e.tax_code_id,
    });
    const inv = (await tx.query<{ total_cents: string }>(`select total_cents from transactions where id = $1`, [invoiceId])).rows[0];
    await tx.query(
      `insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'estimate_to_invoice',$4)`,
      [companyId, invoiceId, id, inv.total_cents],
    );
    await tx.query(`update transactions set status = 'closed', version = version + 1, updated_by = app_auth.uid() where id = $1`, [id]);
    return invoiceId;
  });
}

// ---------------------------------------------------------------------------
// the customer's view of an estimate, by the emailed link (no login)
// ---------------------------------------------------------------------------

const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export type PublicEstimate = Omit<PublicDoc, "due_date" | "terms" | "paid_cents"> & {
  expires_on: string | null; subtotal_cents: number; discount_cents: number; discount_percent: string | null; shipping_cents: number;
  tax_cents: number; tax_label: string | null;
  response: { answer: "accepted" | "rejected"; name: string; at: string } | null;
};

export async function estimateByToken(base: Queryable, token: string): Promise<PublicEstimate | null> {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const r = await base.query<Omit<PublicEstimate, "lines">>(
    `select t.id, t.company_id, t.txn_type, t.doc_number, t.txn_date::text as txn_date, t.expires_on::text as expires_on,
            t.subtotal_cents, t.discount_cents, t.discount_percent::text as discount_percent, coalesce((t.details->>'shipping_cents')::bigint, 0) as shipping_cents,
            t.tax_cents, (select string_agg(p->>'name' || ' ' || (p->>'percent') || '%', ', ') from jsonb_array_elements(coalesce(t.details->'sales_tax'->'parts', '[]'::jsonb)) p) as tax_label,
            t.total_cents, t.balance_cents, t.status, t.voided_at is not null as voided, t.customer_memo, t.details->'customer_response' as response,
            c.display_name as customer, c.billing_address as customer_address, co.name as company, co.address as company_address,
            co.settings->>'email' as company_email, co.settings->>'phone' as company_phone, co.logo_path as company_logo_path, co.timezone,
            (now() at time zone co.timezone)::date::text as today
       from transactions t join contacts c on c.id = t.contact_id join companies co on co.id = t.company_id
      where t.public_token_hash = $1 and t.txn_type = 'estimate'`,
    [hashToken(token)],
  );
  const d = r.rows[0];
  if (!d) return null;
  const lines = await base.query<PublicEstimate["lines"][number]>(
    `select l.description, i.name as item, l.qty::text as qty, l.rate_cents::text as rate_cents, l.amount_cents
       from transaction_lines l left join items i on i.id = l.item_id where l.transaction_id = $1 order by l.line_no`,
    [d.id],
  );
  return {
    ...d, total_cents: Number(d.total_cents), balance_cents: 0, subtotal_cents: Number(d.subtotal_cents), discount_cents: Number(d.discount_cents),
    shipping_cents: Number(d.shipping_cents), tax_cents: Number(d.tax_cents), lines: lines.rows,
  };
}

export const responseInput = z.object({
  answer: z.enum(["accepted", "rejected"]),
  name: z.string().trim().min(1, "Type your name").max(120),
});

/**
 * The customer accepts or declines from the link. Only a Pending (or already answered, not yet
 * converted) estimate can be answered, and not after it expires; their typed name is kept.
 */
export async function respondToEstimate(base: Queryable, token: string, raw: z.input<typeof responseInput>): Promise<"accepted" | "rejected"> {
  const input = responseInput.parse(raw);
  const d = await estimateByToken(base, token);
  if (!d) throw new UserError("This link doesn’t work anymore. Ask for a fresh one.");
  if (d.voided) throw new UserError("This estimate was withdrawn.");
  if (d.status === "closed") throw new UserError("This estimate has already been turned into an invoice.");
  if (d.expires_on && d.expires_on < d.today) throw new UserError("This estimate has expired. Ask for a new one.");
  await base.query(
    `update transactions set status = $2, details = details || jsonb_build_object('customer_response', $3::jsonb), version = version + 1 where id = $1 and txn_type = 'estimate'`,
    [d.id, input.answer, JSON.stringify({ answer: input.answer, name: input.name, at: new Date().toISOString() })],
  );
  return input.answer;
}

