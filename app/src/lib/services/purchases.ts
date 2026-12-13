import { z } from "zod";
import { assertVersion } from "./stale";
import { byName } from "@/lib/util/sort";
import type { Db, Queryable } from "@/lib/db/core";
import { assertBalanced, autoApply, lineAmountCents, type Entry } from "@/lib/ledger/post";
import { systemAccountId } from "./company";
import { isOwnMoney, type EquityAccount } from "@/lib/util/own-money";
import { UserError } from "./lists";
import type { Override } from "./accounting";
import { friendlyDbError, insertEntries, refreshInvoiceBalance } from "./transactions";
import { canEncrypt, decryptField, encryptField, maskTail } from "@/lib/crypto/secrets";

/**
 * M4 purchases: vendors (S28 S29), bills (S30), pay bills (S31), expenses / checks / card charges
 * (S32) and vendor credits (S33). Every money-out document shares one line shape: category lines
 * (an account and an amount) and item lines (a product with qty × rate, booked to its expense account).
 */

type DbWithTx = Pick<Db, "transaction">;
const noOverride: Override = async () => {};
const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const decimal4 = z.union([z.number(), z.string()]).transform((v) => String(v).trim()).refine((v) => /^-?\d*(\.\d{0,4})?$/.test(v) && v !== "" && v !== "-", "Enter a number");
const MAX_CENTS = 99_999_999_999_99;

function closedOr(e: unknown): never {
  if (e instanceof UserError) throw e;
  if (String((e as Error)?.message).includes("books are closed")) throw new UserError("That date is in a closed period. Enter the closing password to change it.", "closingPassword");
  friendlyDbError(e);
}

// ---------------------------------------------------------------------------
// vendors (S28 S29)
// ---------------------------------------------------------------------------

const address = z.object({
  line1: z.string().trim().max(200).optional(), line2: z.string().trim().max(200).optional(), city: z.string().trim().max(100).optional(),
  region: z.string().trim().max(100).optional(), postal: z.string().trim().max(20).optional(), country: z.string().trim().max(60).optional(),
}).optional().default({});
const emailList = z.string().max(1000).optional().transform((v, ctx) => {
  const list = (v ?? "").split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean);
  for (const e of list) if (!z.string().email().safeParse(e).success) { ctx.addIssue({ code: "custom", message: `${e} isn't a valid email` }); return z.NEVER; }
  if (list.length > 5) { ctx.addIssue({ code: "custom", message: "Up to 5 emails" }); return z.NEVER; }
  return list;
});

export const vendorInput = z.object({
  displayName: z.string().trim().min(1, "Enter a display name").max(200, "Keep it under 200 characters"),
  companyName: optText(200),
  givenName: optText(100),
  familyName: optText(100),
  emails: emailList,
  phone: optText(40),
  address,
  termsId: uuid.nullable().optional().transform((v) => v ?? null),
  accountNo: optText(40),
  track1099: z.boolean().optional().default(false),
  /** SSN or EIN for the 1099. Shown masked; only people who can edit vendors see it. */
  taxId: z.string().trim().max(20).regex(/^[0-9-]*$/, "Digits and dashes only").optional().nullable().transform((v) => v || null),
  notes: optText(4000),
});
export type VendorInput = z.input<typeof vendorInput>;

export async function saveVendor(db: Queryable, companyId: string, id: string | null, raw: VendorInput): Promise<string> {
  const i = vendorInput.parse(raw);
  if (i.taxId && !canEncrypt()) throw new UserError("Tax IDs can't be saved yet: the app's encryption key isn't set up", "taxId");
  // the tax ID is only rewritten when a new one is typed; the form never receives the stored one
  const taxId = i.taxId ? encryptField(i.taxId) : null;
  const params = [companyId, i.displayName, i.companyName, i.givenName, i.familyName, i.emails, i.phone, JSON.stringify(i.address), i.termsId, i.track1099, taxId, i.notes, i.accountNo];
  try {
    if (!id) {
      const r = await db.query<{ id: string }>(
        `insert into contacts (company_id, kind, display_name, company_name, given_name, family_name, emails, phone, billing_address, terms_id, track_1099, tax_id, notes, account_number)
         values ($1,'vendor',$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13) returning id`,
        params,
      );
      return r.rows[0].id;
    }
    const r = await db.query<{ id: string }>(
      `update contacts set display_name = $2, company_name = $3, given_name = $4, family_name = $5, emails = $6, phone = $7,
              billing_address = $8::jsonb, terms_id = $9, track_1099 = $10, tax_id = coalesce($11, tax_id), notes = $12, account_number = $13
        where id = $14 and company_id = $1 and kind = 'vendor' returning id`,
      [...params, id],
    );
    if (r.rows.length === 0) throw new UserError("That vendor no longer exists");
    return id;
  } catch (e) {
    if (String((e as Error)?.message).includes("contacts_display_name")) throw new UserError("A customer or vendor already has that display name", "displayName");
    throw e;
  }
}

export async function setVendorActive(db: Queryable, companyId: string, id: string, active: boolean) {
  if (!active) {
    const open = await db.query<{ n: number }>(
      `select coalesce(sum(balance_cents),0)::bigint as n from transactions where contact_id = $1 and company_id = $2 and txn_type = 'bill' and voided_at is null`,
      [id, companyId],
    );
    if (Number(open.rows[0].n) > 0) throw new UserError("You still owe this vendor. Pay or void their open bills first.");
  }
  const r = await db.query(`update contacts set is_active = $3 where id = $1 and company_id = $2 and kind = 'vendor' returning id`, [id, companyId, active]);
  if (r.rows.length === 0) throw new UserError("That vendor no longer exists");
}

export type VendorDetail = {
  id: string; display_name: string; company_name: string | null; given_name: string | null; family_name: string | null; emails: string[]; phone: string | null;
  address: Record<string, string>; terms_id: string | null; terms: string | null; account_no: string | null; track_1099: boolean;
  /** masked: only the last 4 digits ever leave the server */
  tax_id_masked: string | null;
  notes: string | null; is_active: boolean; open_cents: number; overdue_cents: number; credit_cents: number; paid_30_cents: number;
};

export async function getVendor(db: Queryable, companyId: string, id: string, today: string): Promise<VendorDetail | null> {
  const r = await db.query<Omit<VendorDetail, "tax_id_masked"> & { tax_id: string | null }>(
    `select c.id, c.display_name, c.company_name, c.given_name, c.family_name, c.emails, c.phone, c.billing_address as address, c.terms_id, te.name as terms,
            c.account_number as account_no, c.track_1099, c.tax_id, c.notes, c.is_active,
            coalesce((select sum(balance_cents) from transactions t where t.contact_id = c.id and t.txn_type = 'bill' and t.voided_at is null), 0)::bigint as open_cents,
            coalesce((select sum(balance_cents) from transactions t where t.contact_id = c.id and t.txn_type = 'bill' and t.voided_at is null and t.due_date < $3::date), 0)::bigint as overdue_cents,
            coalesce((select sum(balance_cents) from transactions t where t.contact_id = c.id and t.txn_type = 'vendor_credit' and t.voided_at is null), 0)::bigint as credit_cents,
            coalesce((select sum(total_cents) from transactions t where t.contact_id = c.id and t.txn_type in ('bill_payment','expense','check','cc_charge') and t.voided_at is null and t.txn_date > $3::date - 30), 0)::bigint as paid_30_cents
       from contacts c left join terms te on te.id = c.terms_id
      where c.company_id = $1 and c.id = $2 and c.kind = 'vendor'`,
    [companyId, id, today],
  );
  const v = r.rows[0];
  if (!v) return null;
  const { tax_id, ...rest } = v;
  return { ...rest, tax_id_masked: maskTail(decryptField(tax_id)), emails: v.emails ?? [], address: v.address ?? {}, open_cents: Number(v.open_cents), overdue_cents: Number(v.overdue_cents), credit_cents: Number(v.credit_cents), paid_30_cents: Number(v.paid_30_cents) };
}

export type VendorRow = { id: string; display_name: string; company_name: string | null; phone: string | null; emails: string[]; is_active: boolean; track_1099: boolean; open_cents: number; overdue_cents: number };

export async function listVendors(db: Queryable, companyId: string, opts: { today: string; q?: string | null; includeInactive?: boolean }): Promise<VendorRow[]> {
  const r = await db.query<VendorRow>(
    `select c.id, c.display_name, c.company_name, c.phone, c.emails, c.is_active, c.track_1099,
            coalesce(sum(t.balance_cents), 0)::bigint as open_cents,
            coalesce(sum(t.balance_cents) filter (where t.due_date < $2::date), 0)::bigint as overdue_cents
       from contacts c
       left join transactions t on t.contact_id = c.id and t.txn_type = 'bill' and t.voided_at is null and t.balance_cents > 0
      where c.company_id = $1 and c.kind = 'vendor' and ($4 or c.is_active)
        and ($3::text is null or c.display_name ilike '%' || $3 || '%' or c.company_name ilike '%' || $3 || '%' or array_to_string(c.emails, ' ') ilike '%' || $3 || '%')
      group by c.id order by lower(c.display_name)`,
    [companyId, opts.today, opts.q?.trim() || null, !!opts.includeInactive],
  );
  return r.rows
    .map((v) => ({ ...v, emails: v.emails ?? [], open_cents: Number(v.open_cents), overdue_cents: Number(v.overdue_cents) }))
    .sort(byName((v) => v.display_name));
}

/** money bar on Vendors (S28): overdue bills, open bills, paid in the last 30 days */
export async function purchasesMoneyBar(db: Queryable, companyId: string, today: string) {
  const r = await db.query<{ overdue_n: number; overdue_c: number; open_n: number; open_c: number; paid_n: number; paid_c: number }>(
    `select
        count(*) filter (where txn_type = 'bill' and balance_cents > 0 and voided_at is null and due_date < $2::date)::int as overdue_n,
        coalesce(sum(balance_cents) filter (where txn_type = 'bill' and balance_cents > 0 and voided_at is null and due_date < $2::date), 0)::bigint as overdue_c,
        count(*) filter (where txn_type = 'bill' and balance_cents > 0 and voided_at is null and (due_date >= $2::date or due_date is null))::int as open_n,
        coalesce(sum(balance_cents) filter (where txn_type = 'bill' and balance_cents > 0 and voided_at is null and (due_date >= $2::date or due_date is null)), 0)::bigint as open_c,
        count(*) filter (where txn_type in ('bill_payment','expense','check','cc_charge') and voided_at is null and txn_date > $2::date - 30)::int as paid_n,
        coalesce(sum(total_cents) filter (where txn_type in ('bill_payment','expense','check','cc_charge') and voided_at is null and txn_date > $2::date - 30), 0)::bigint as paid_c
       from transactions where company_id = $1`,
    [companyId, today],
  );
  const m = r.rows[0];
  return { overdue_n: m.overdue_n, overdue_c: Number(m.overdue_c), open_n: m.open_n, open_c: Number(m.open_c), paid_n: m.paid_n, paid_c: Number(m.paid_c) };
}

// ---------------------------------------------------------------------------
// lines: category (account + amount) and item (product, qty × rate)
// ---------------------------------------------------------------------------

export const purchaseLineInput = z.object({
  kind: z.enum(["category", "item"]),
  accountId: uuid.nullable().optional(),
  itemId: uuid.nullable().optional(),
  description: z.string().max(4000).optional().nullable(),
  amountCents: z.number().int().optional().nullable(),
  qty: decimal4.optional().nullable(),
  rateCents: decimal4.optional().nullable(),
});
export type PurchaseLineInput = z.input<typeof purchaseLineInput>;

export type PurchaseLine = {
  lineNo: number; kind: "category" | "item"; accountId: string; itemId: string | null; description: string | null; qty: string | null; rate: string | null; amountCents: number;
};

const NOT_A_CATEGORY = new Set(["accounts_receivable", "accounts_payable"]);

/** typed lines → lines with their account and exact amount. Blank rows are dropped. */
export async function resolvePurchaseLines(tx: Queryable, companyId: string, raw: z.output<typeof purchaseLineInput>[]): Promise<PurchaseLine[]> {
  const accounts = new Map(
    (await tx.query<{ id: string; account_type: string; is_active: boolean; name: string }>(`select id, account_type, is_active, name from accounts where company_id = $1`, [companyId])).rows.map((a) => [a.id, a]),
  );
  const items = new Map(
    (await tx.query<{ id: string; name: string; expense_account_id: string | null; item_type: string; asset_account_id: string | null }>(`select id, name, expense_account_id, item_type, asset_account_id from items where company_id = $1`, [companyId])).rows.map((i) => [i.id, i]),
  );
  const used = raw.filter((l) => (l.kind === "category" ? l.accountId || l.amountCents : l.itemId) || l.description?.trim());
  const lines = used.map((l, i): PurchaseLine => {
    const n = i + 1;
    if (l.kind === "category") {
      const a = l.accountId ? accounts.get(l.accountId) : undefined;
      if (!a) throw new UserError(`Line ${n}: choose a category`, "lines");
      if (!a.is_active) throw new UserError(`Line ${n}: ${a.name} is inactive`, "lines");
      if (NOT_A_CATEGORY.has(a.account_type)) throw new UserError(`Line ${n}: ${a.name} can't be used as a category. Use a bill, invoice or payment for it.`, "lines");
      if (l.amountCents == null || l.amountCents === 0) throw new UserError(`Line ${n}: enter an amount`, "lines");
      if (Math.abs(l.amountCents) > MAX_CENTS) throw new UserError(`Line ${n}: that amount is too large`, "lines");
      return { lineNo: n, kind: "category", accountId: a.id, itemId: null, description: l.description?.trim() || null, qty: null, rate: null, amountCents: l.amountCents };
    }
    const it = l.itemId ? items.get(l.itemId) : undefined;
    if (!it) throw new UserError(`Line ${n}: choose a product or service`, "lines");
    if (!it.expense_account_id) throw new UserError(`${it.name} has no expense account. Edit it and tick "I buy this from a vendor".`, "lines");
    const qty = l.qty ?? "1";
    const rate = l.rateCents ?? "0";
    const amountCents = lineAmountCents(qty, rate);
    if (!Number.isSafeInteger(amountCents) || Math.abs(amountCents) > MAX_CENTS) throw new UserError(`Line ${n}: that amount is too large`, "lines");
    if (amountCents === 0) throw new UserError(`Line ${n}: enter a quantity and rate`, "lines");
    // stock you buy is an asset until it's sold (services/inventory.ts)
    const account = it.item_type === "inventory" && it.asset_account_id ? it.asset_account_id : it.expense_account_id;
    return { lineNo: n, kind: "item", accountId: account, itemId: it.id, description: l.description?.trim() || null, qty, rate, amountCents };
  });
  if (lines.length === 0) throw new UserError("Add at least one line: a category and amount, or a product", "lines");
  const total = lines.reduce((s, l) => s + l.amountCents, 0);
  if (total <= 0) throw new UserError("The total must be above zero", "lines");
  return lines;
}

/**
 * Money out: debit each line's account, credit `creditAccountId` (A/P for a bill, the bank or card
 * for an expense). `reverse` flips every entry, for a vendor credit. Negative lines (a discount
 * from the vendor) post the other way.
 */
export function postPurchase(doc: { creditAccountId: string; contactId: string | null; lines: PurchaseLine[]; reverse?: boolean }): Entry[] {
  const total = doc.lines.reduce((s, l) => s + l.amountCents, 0);
  const entries: Entry[] = [{ accountId: doc.creditAccountId, debitCents: 0, creditCents: total, contactId: doc.contactId }];
  for (const l of doc.lines) {
    entries.push(
      l.amountCents > 0
        ? { accountId: l.accountId, debitCents: l.amountCents, creditCents: 0, lineNo: l.lineNo, contactId: doc.contactId, itemId: l.itemId, memo: l.description }
        : { accountId: l.accountId, debitCents: 0, creditCents: -l.amountCents, lineNo: l.lineNo, contactId: doc.contactId, itemId: l.itemId, memo: l.description },
    );
  }
  return assertBalanced(doc.reverse ? entries.map((e) => ({ ...e, debitCents: e.creditCents, creditCents: e.debitCents })) : entries);
}

export async function writePurchaseLines(tx: Queryable, companyId: string, txnId: string, date: string, lines: PurchaseLine[], entries: Entry[]) {
  const lineIds = new Map<number, string>();
  for (const l of lines) {
    const r = await tx.query<{ id: string }>(
      `insert into transaction_lines (company_id, transaction_id, line_no, line_kind, item_id, account_id, description, qty, rate_cents, amount_cents)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [companyId, txnId, l.lineNo, l.kind, l.itemId, l.accountId, l.description, l.qty, l.rate, l.amountCents],
    );
    lineIds.set(l.lineNo, r.rows[0].id);
  }
  await insertEntries(tx, companyId, txnId, date, entries, lineIds);
}

async function vendorOrThrow(tx: Queryable, companyId: string, id: string) {
  const v = (await tx.query<{ id: string; is_active: boolean }>(`select id, is_active from contacts where id = $1 and company_id = $2 and kind = 'vendor'`, [id, companyId])).rows[0];
  if (!v) throw new UserError("Choose a vendor", "vendorId");
  return v;
}

/** where the money came from: a bank account, a credit card, or the owner's own pocket (lib/util/own-money) */
export async function payFromAccount(tx: Queryable, companyId: string, id: string) {
  const a = (await tx.query<EquityAccount>(`select account_type, name, detail_type, system_role from accounts where id = $1 and company_id = $2 and is_active`, [id, companyId])).rows[0];
  if (!a || !(a.account_type === "bank" || a.account_type === "credit_card" || isOwnMoney(a))) throw new UserError("Pay from a bank account or credit card", "paymentAccountId");
  return a;
}

// ---------------------------------------------------------------------------
// bill (S30, F08)
// ---------------------------------------------------------------------------

export const billInput = z.object({
  vendorId: z.string().uuid("Choose a vendor"),
  txnDate: isoDate,
  dueDate: isoDate,
  termsId: uuid.nullable().optional(),
  docNumber: z.string().trim().max(40).optional().nullable(),
  privateNote: optText(4000),
  lines: z.array(purchaseLineInput).min(1, "Add at least one line").max(500, "That's too many lines"),
});

/** money you owe a vendor: expenses up, A/P up. The bill's balance is what's still to pay. */
export async function createBill(db: DbWithTx, companyId: string, raw: z.input<typeof billInput>, override: Override = noOverride): Promise<string> {
  const input = billInput.parse(raw);
  if (input.dueDate < input.txnDate) throw new UserError("The due date can't be before the bill date", "dueDate");
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      await vendorOrThrow(tx, companyId, input.vendorId);
      const docNumber = input.docNumber?.trim() || null;
      if (docNumber) {
        const dup = await tx.query(`select 1 from transactions where company_id = $1 and contact_id = $2 and txn_type = 'bill' and doc_number = $3 and voided_at is null`, [companyId, input.vendorId, docNumber]);
        if (dup.rows.length) throw new UserError("You already entered a bill with this number from this vendor", "docNumber");
      }
      const ap = await systemAccountId(tx, companyId, "accounts_payable");
      const lines = await resolvePurchaseLines(tx, companyId, input.lines);
      const total = lines.reduce((s, l) => s + l.amountCents, 0);
      const entries = postPurchase({ creditAccountId: ap, contactId: input.vendorId, lines });
      const t = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, doc_number, txn_date, due_date, contact_id, account_id, terms_id, subtotal_cents, total_cents, balance_cents,
                                   status, private_note, created_by, updated_by)
         values ($1,'bill',$2,$3,$4,$5,$6,$7,$8,$8,$8,'open',$9,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, docNumber, input.txnDate, input.dueDate, input.vendorId, ap, input.termsId ?? null, total, input.privateNote],
      );
      await writePurchaseLines(tx, companyId, t.rows[0].id, input.txnDate, lines, entries);
      return t.rows[0].id;
    } catch (e) {
      closedOr(e);
    }
  });
}

// ---------------------------------------------------------------------------
// expense, check, credit card charge (S32)
// ---------------------------------------------------------------------------

export const expenseInput = z.object({
  /** who was paid; optional (a parking meter has no vendor record). Any customer, vendor or employee. */
  payeeId: uuid.nullable().optional().transform((v) => v ?? null),
  paymentAccountId: z.string().uuid("Choose the account you paid from"),
  txnDate: isoDate,
  /** a check prints a number from the bank account; otherwise it's an expense (debit card, cash, transfer) */
  asCheck: z.boolean().optional().default(false),
  paymentMethodId: uuid.nullable().optional(),
  refNo: optText(40),
  privateNote: optText(4000),
  lines: z.array(purchaseLineInput).min(1, "Add at least one line").max(500, "That's too many lines"),
});

/** money already spent: expenses up, the bank (or the card's balance owed, or what the owner put in) moves the other way */
export async function createExpense(db: DbWithTx, companyId: string, raw: z.input<typeof expenseInput>, override: Override = noOverride): Promise<string> {
  const input = expenseInput.parse(raw);
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      const acct = await payFromAccount(tx, companyId, input.paymentAccountId);
      if (input.payeeId) {
        const p = await tx.query(`select 1 from contacts where id = $1 and company_id = $2`, [input.payeeId, companyId]);
        if (!p.rows.length) throw new UserError("That payee no longer exists", "payeeId");
      }
      if (input.asCheck && acct.account_type !== "bank") throw new UserError("Checks come from a bank account", "paymentAccountId");
      const type = acct.account_type === "credit_card" ? "cc_charge" : input.asCheck ? "check" : "expense";
      const lines = await resolvePurchaseLines(tx, companyId, input.lines);
      const total = lines.reduce((s, l) => s + l.amountCents, 0);
      const entries = postPurchase({ creditAccountId: input.paymentAccountId, contactId: input.payeeId, lines });
      const t = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, doc_number, txn_date, contact_id, account_id, payment_method_id, subtotal_cents, total_cents, balance_cents,
                                   status, private_note, created_by, updated_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$8,0,'paid',$9,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, type, input.refNo, input.txnDate, input.payeeId, input.paymentAccountId, input.paymentMethodId ?? null, total, input.privateNote],
      );
      await writePurchaseLines(tx, companyId, t.rows[0].id, input.txnDate, lines, entries);
      return t.rows[0].id;
    } catch (e) {
      closedOr(e);
    }
  });
}

// ---------------------------------------------------------------------------
// vendor credit (S33)
// ---------------------------------------------------------------------------

export const vendorCreditInput = z.object({
  vendorId: z.string().uuid("Choose a vendor"),
  txnDate: isoDate,
  docNumber: z.string().trim().max(40).optional().nullable(),
  privateNote: optText(4000),
  lines: z.array(purchaseLineInput).min(1, "Add at least one line").max(500, "That's too many lines"),
});

/** a vendor owes you (a return, a refund on account): A/P down, expenses down. Used when paying bills. */
export async function createVendorCredit(db: DbWithTx, companyId: string, raw: z.input<typeof vendorCreditInput>, override: Override = noOverride): Promise<string> {
  const input = vendorCreditInput.parse(raw);
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      await vendorOrThrow(tx, companyId, input.vendorId);
      const ap = await systemAccountId(tx, companyId, "accounts_payable");
      const lines = await resolvePurchaseLines(tx, companyId, input.lines);
      const total = lines.reduce((s, l) => s + l.amountCents, 0);
      const entries = postPurchase({ creditAccountId: ap, contactId: input.vendorId, lines, reverse: true });
      const t = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, doc_number, txn_date, contact_id, account_id, subtotal_cents, total_cents, balance_cents,
                                   status, private_note, created_by, updated_by)
         values ($1,'vendor_credit',$2,$3,$4,$5,$6,$6,$6,'open',$7,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, input.docNumber?.trim() || null, input.txnDate, input.vendorId, ap, total, input.privateNote],
      );
      await writePurchaseLines(tx, companyId, t.rows[0].id, input.txnDate, lines, entries);
      return t.rows[0].id;
    } catch (e) {
      closedOr(e);
    }
  });
}

// ---------------------------------------------------------------------------
// pay bills (S31, F08)
// ---------------------------------------------------------------------------

export type OpenBill = { id: string; doc_number: string | null; txn_date: string; due_date: string | null; vendor_id: string; vendor: string; total_cents: number; balance_cents: number; overdue: boolean };

export async function openBills(db: Queryable, companyId: string, today: string, vendorId?: string | null): Promise<OpenBill[]> {
  const r = await db.query<OpenBill>(
    `select t.id, t.doc_number, t.txn_date::text as txn_date, t.due_date::text as due_date, t.contact_id as vendor_id, c.display_name as vendor,
            t.total_cents, t.balance_cents, (t.due_date < $2::date) as overdue
       from transactions t join contacts c on c.id = t.contact_id
      where t.company_id = $1 and t.txn_type = 'bill' and t.voided_at is null and t.balance_cents > 0 and ($3::uuid is null or t.contact_id = $3)
      order by coalesce(t.due_date, t.txn_date), lower(c.display_name), t.txn_date`,
    [companyId, today, vendorId ?? null],
  );
  return r.rows.map((b) => ({ ...b, total_cents: Number(b.total_cents), balance_cents: Number(b.balance_cents) }));
}

/** unused vendor credit per vendor */
export async function vendorCredits(db: Queryable, companyId: string): Promise<Record<string, number>> {
  const r = await db.query<{ contact_id: string; c: number }>(
    `select contact_id, sum(balance_cents)::bigint as c from transactions where company_id = $1 and txn_type = 'vendor_credit' and voided_at is null and balance_cents > 0 group by contact_id`,
    [companyId],
  );
  return Object.fromEntries(r.rows.map((x) => [x.contact_id, Number(x.c)]));
}

export const payBillsInput = z.object({
  paymentAccountId: z.string().uuid("Choose the account you paid from"),
  txnDate: isoDate,
  paymentMethodId: uuid.nullable().optional(),
  /** first check number; each vendor's payment takes the next one */
  startingCheckNo: z.string().trim().regex(/^\d{0,12}$/, "Digits only").optional().nullable().transform((v) => v || null),
  bills: z.array(z.object({ billId: uuid, payCents: z.number().int().nonnegative(), creditCents: z.number().int().nonnegative().default(0) })).min(1, "Tick at least one bill").max(500),
});

/**
 * One payment per vendor, as the bank sees it: it may cover several of their bills. Credits are
 * used first, from the vendor's oldest credit. Returns the payments made.
 */
export async function payBills(db: DbWithTx, companyId: string, raw: z.input<typeof payBillsInput>, override: Override = noOverride): Promise<string[]> {
  const input = payBillsInput.parse(raw);
  const rows = input.bills.filter((b) => b.payCents + b.creditCents > 0);
  if (rows.length === 0) throw new UserError("Enter an amount to pay on at least one bill", "bills");
  if (new Set(rows.map((r) => r.billId)).size !== rows.length) throw new UserError("A bill is listed twice", "bills");
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      const acct = await payFromAccount(tx, companyId, input.paymentAccountId);
      const ap = await systemAccountId(tx, companyId, "accounts_payable");
      // lock the bills so two people can't pay the same balance
      const bills = await tx.query<{ id: string; contact_id: string; balance_cents: number; doc_number: string | null; txn_date: string }>(
        `select id, contact_id, balance_cents, doc_number, txn_date::text as txn_date from transactions
          where company_id = $1 and id = any($2::uuid[]) and txn_type = 'bill' and voided_at is null for update`,
        [companyId, rows.map((r) => r.billId)],
      );
      const byId = new Map(bills.rows.map((b) => [b.id, b]));
      const byVendor = new Map<string, typeof rows>();
      for (const r of rows) {
        const b = byId.get(r.billId);
        if (!b) throw new UserError("One of those bills was voided or deleted. Reload and try again.", "bills");
        if (r.payCents + r.creditCents > Number(b.balance_cents)) {
          throw new UserError(`Bill ${b.doc_number ?? "without a number"} only has $${(Number(b.balance_cents) / 100).toFixed(2)} left to pay. Someone may have paid it meanwhile.`, "bills");
        }
        if (b.txn_date > input.txnDate) throw new UserError("The payment date can't be before the bills it pays", "txnDate");
        byVendor.set(b.contact_id, [...(byVendor.get(b.contact_id) ?? []), r]);
      }
      let checkNo = input.startingCheckNo ? BigInt(input.startingCheckNo) : null;
      const made: string[] = [];
      for (const [vendorId, vrows] of byVendor) {
        // credits: oldest first, never more than the vendor has
        const creditWanted = vrows.reduce((s, r) => s + r.creditCents, 0);
        if (creditWanted > 0) {
          const credits = await tx.query<{ id: string; balance_cents: number; txn_date: string }>(
            `select id, balance_cents, txn_date::text as txn_date from transactions
              where company_id = $1 and contact_id = $2 and txn_type = 'vendor_credit' and voided_at is null and balance_cents > 0
              order by txn_date, created_at for update`,
            [companyId, vendorId],
          );
          const available = credits.rows.reduce((s, c) => s + Number(c.balance_cents), 0);
          if (creditWanted > available) throw new UserError("That's more credit than this vendor has given you", "bills");
          const pool = credits.rows.map((c) => ({ id: c.id, left: Number(c.balance_cents) }));
          for (const r of vrows) {
            let need = r.creditCents;
            for (const c of pool) {
              if (need === 0) break;
              const take = Math.min(need, c.left);
              if (take === 0) continue;
              await tx.query(
                `insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'credit_application',$4)
                 on conflict (from_transaction_id, to_transaction_id, link_type) do update set amount_cents = transaction_links.amount_cents + excluded.amount_cents`,
                [companyId, c.id, r.billId, take],
              );
              c.left -= take;
              need -= take;
            }
          }
          for (const c of pool) {
            await tx.query(`update transactions set balance_cents = $2::bigint, status = case when $2::bigint = 0 then 'closed' else 'open' end where id = $1`, [c.id, c.left]);
          }
        }
        const paying = vrows.filter((r) => r.payCents > 0);
        const amount = paying.reduce((s, r) => s + r.payCents, 0);
        if (amount > 0) {
          const entries = assertBalanced([
            { accountId: ap, debitCents: amount, creditCents: 0, contactId: vendorId },
            { accountId: input.paymentAccountId, debitCents: 0, creditCents: amount, contactId: vendorId },
          ]);
          const docNumber = acct.account_type === "bank" && checkNo != null ? (checkNo++).toString() : null;
          const t = await tx.query<{ id: string }>(
            `insert into transactions (company_id, txn_type, doc_number, txn_date, contact_id, account_id, payment_method_id, total_cents, balance_cents, status, created_by, updated_by)
             values ($1,'bill_payment',$2,$3,$4,$5,$6,$7,0,'paid',app_auth.uid(),app_auth.uid()) returning id`,
            [companyId, docNumber, input.txnDate, vendorId, input.paymentAccountId, input.paymentMethodId ?? null, amount],
          );
          const id = t.rows[0].id;
          await insertEntries(tx, companyId, id, input.txnDate, entries, new Map());
          for (const r of paying) {
            await tx.query(
              `insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'payment_application',$4)`,
              [companyId, id, r.billId, r.payCents],
            );
          }
          made.push(id);
        }
        for (const r of vrows) await refreshInvoiceBalance(tx, r.billId);
      }
      return made;
    } catch (e) {
      closedOr(e);
    }
  });
}

/** the bills a vendor credit or bill payment covered, for "Apply credit" outside Pay bills */
export async function applyVendorCredits(db: DbWithTx, companyId: string, vendorId: string) {
  await db.transaction(async (tx) => {
    const credits = await tx.query<{ id: string; balance_cents: number }>(
      `select id, balance_cents from transactions where company_id = $1 and contact_id = $2 and txn_type = 'vendor_credit' and voided_at is null and balance_cents > 0 order by txn_date, created_at for update`,
      [companyId, vendorId],
    );
    for (const c of credits.rows) {
      const bills = await tx.query<{ id: string; txn_date: string; due_date: string | null; balance_cents: number }>(
        `select id, txn_date::text as txn_date, due_date::text as due_date, balance_cents from transactions
          where company_id = $1 and contact_id = $2 and txn_type = 'bill' and voided_at is null and balance_cents > 0 for update`,
        [companyId, vendorId],
      );
      let used = 0;
      for (const p of autoApply(Number(c.balance_cents), bills.rows.map((b) => ({ id: b.id, txnDate: b.txn_date, dueDate: b.due_date, balanceCents: Number(b.balance_cents) })))) {
        await tx.query(
          `insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'credit_application',$4)
           on conflict (from_transaction_id, to_transaction_id, link_type) do update set amount_cents = transaction_links.amount_cents + excluded.amount_cents`,
          [companyId, c.id, p.id, p.amountCents],
        );
        await refreshInvoiceBalance(tx, p.id);
        used += p.amountCents;
      }
      const left = Number(c.balance_cents) - used;
      await tx.query(`update transactions set balance_cents = $2::bigint, status = case when $2::bigint = 0 then 'closed' else 'open' end where id = $1`, [c.id, left]);
    }
  });
}

// ---------------------------------------------------------------------------
// reads
// ---------------------------------------------------------------------------

export const PURCHASE_TYPES = ["bill", "bill_payment", "expense", "check", "cc_charge", "cc_credit", "vendor_credit"] as const;
export type PurchaseType = (typeof PURCHASE_TYPES)[number];

export type ExpenseRow = {
  id: string; txn_type: PurchaseType; doc_number: string | null; txn_date: string; due_date: string | null; contact_id: string | null; payee: string | null;
  account: string | null; category: string | null; total_cents: number; balance_cents: number; status: string; is_overdue: boolean;
};

export async function listExpenses(
  db: Queryable,
  companyId: string,
  opts: { today: string; type?: string | null; status?: string | null; vendorId?: string | null; from?: string | null; to?: string | null; q?: string | null; limit?: number },
): Promise<ExpenseRow[]> {
  const r = await db.query<ExpenseRow>(
    `select t.id, t.txn_type, t.doc_number, t.txn_date::text as txn_date, t.due_date::text as due_date, t.contact_id, c.display_name as payee, a.name as account,
            (select case when count(distinct l.account_id) > 1 then '(split)' else max(la.name) end
               from transaction_lines l join accounts la on la.id = l.account_id where l.transaction_id = t.id) as category,
            t.total_cents, t.balance_cents,
            case when t.voided_at is not null then 'voided' else t.status end as status,
            (t.txn_type = 'bill' and t.balance_cents > 0 and t.voided_at is null and t.due_date < $2::date) as is_overdue
       from transactions t left join contacts c on c.id = t.contact_id left join accounts a on a.id = t.account_id
      where t.company_id = $1 and t.txn_type = any($3::text[])
        and ($4::text is null or t.txn_type = $4 or ($4 = 'expense' and t.txn_type in ('expense','check','cc_charge','cc_credit')))
        and ($5::uuid is null or t.contact_id = $5)
        and ($6::text is null
             or ($6 = 'overdue' and t.txn_type = 'bill' and t.balance_cents > 0 and t.voided_at is null and t.due_date < $2::date)
             or ($6 = 'open' and t.txn_type = 'bill' and t.balance_cents > 0 and t.voided_at is null)
             or ($6 = 'paid' and t.txn_type = 'bill' and t.status = 'paid' and t.voided_at is null)
             or ($6 = 'voided' and t.voided_at is not null))
        and ($7::date is null or t.txn_date >= $7::date)
        and ($8::date is null or t.txn_date <= $8::date)
        and ($9::text is null or c.display_name ilike '%' || $9 || '%' or t.doc_number ilike $9 || '%')
      order by t.txn_date desc, t.created_at desc
      limit $10`,
    [companyId, opts.today, [...PURCHASE_TYPES], opts.type || null, opts.vendorId || null, opts.status || null, opts.from || null, opts.to || null, opts.q?.trim() || null, opts.limit ?? 200],
  );
  return r.rows.map((x) => ({ ...x, total_cents: Number(x.total_cents), balance_cents: Number(x.balance_cents) }));
}

export async function vendorTransactions(db: Queryable, companyId: string, vendorId: string, today: string) {
  return listExpenses(db, companyId, { today, vendorId, limit: 500 });
}

// ---------------------------------------------------------------------------
// edit after saving (S30, S32, S33)
// ---------------------------------------------------------------------------

export type EditablePurchase = "bill" | "expense" | "vendor_credit";
const EDIT_TYPES: Record<EditablePurchase, string[]> = { bill: ["bill"], expense: ["expense", "check", "cc_charge"], vendor_credit: ["vendor_credit"] };

/**
 * change a saved bill, expense (check, card charge) or vendor credit: its lines and postings are
 * rewritten in one transaction, the way invoices are. What other documents already rely on stays
 * true: a bill or credit can't drop below what's been paid or used, nor change vendor once it has;
 * a reconciled line keeps its date, amount and account (the database refuses otherwise); dates in a
 * closed period need the closing password.
 */
export async function updatePurchase(db: DbWithTx, companyId: string, id: string, kind: EditablePurchase, raw: unknown, override: Override = noOverride, version?: number | null) {
  const input = kind === "bill" ? { ...billInput.parse(raw), payeeId: null } : kind === "vendor_credit" ? { ...vendorCreditInput.parse(raw), payeeId: null } : expenseInput.parse(raw);
  if (kind === "bill" && "dueDate" in input && input.dueDate < input.txnDate) throw new UserError("The due date can't be before the bill date", "dueDate");
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      await assertVersion(tx, companyId, id, version);
      const cur = (await tx.query<{ txn_type: string; contact_id: string | null; voided_at: string | null; used: string }>(
        `select txn_type, contact_id, voided_at,
                (case when txn_type = 'vendor_credit'
                   then coalesce((select sum(amount_cents) from transaction_links l where l.from_transaction_id = t.id and l.link_type = 'credit_application'), 0)
                   else coalesce((select sum(amount_cents) from transaction_links l where l.to_transaction_id = t.id and l.link_type in ('payment_application','credit_application')), 0) end)::bigint as used
           from transactions t where id = $1 and company_id = $2 for update`,
        [id, companyId],
      )).rows[0];
      if (!cur || !EDIT_TYPES[kind].includes(cur.txn_type)) throw new UserError("That no longer exists");
      if (cur.voided_at) throw new UserError("A void transaction can't be changed");
      const used = Number(cur.used);
      const lines = await resolvePurchaseLines(tx, companyId, input.lines);
      const total = lines.reduce((s, l) => s + l.amountCents, 0);
      const noun = kind === "vendor_credit" ? "used against bills" : "paid";

      if (kind === "expense") {
        const e = input as z.output<typeof expenseInput>;
        const acct = await payFromAccount(tx, companyId, e.paymentAccountId);
        if (e.payeeId && !(await tx.query(`select 1 from contacts where id = $1 and company_id = $2`, [e.payeeId, companyId])).rows.length) throw new UserError("That payee no longer exists", "payeeId");
        if (e.asCheck && acct.account_type !== "bank") throw new UserError("Checks come from a bank account", "paymentAccountId");
        const type = acct.account_type === "credit_card" ? "cc_charge" : e.asCheck ? "check" : "expense";
        // filed from a bank line: the bank says how much left which account, so those stay put
        const was = (await tx.query<{ total_cents: string; account_id: string }>(`select total_cents, account_id from transactions where id = $1`, [id])).rows[0];
        if ((Number(was.total_cents) !== total || was.account_id !== e.paymentAccountId) && (await tx.query(
          `select 1 from bank_feed_txns f where f.company_id = $1 and (f.resolved_transaction_id = $2 or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = f.id and m.transaction_id = $2))`,
          [companyId, id])).rows.length) {
          throw new UserError("This came from a line on your bank statement, so its amount and account follow the bank. Change the categories here, or undo the line on Banking to re-file it.", "lines");
        }
        const entries = postPurchase({ creditAccountId: e.paymentAccountId, contactId: e.payeeId, lines });
        await tx.query(
          `update transactions set txn_type = $3, doc_number = $4, txn_date = $5, contact_id = $6, account_id = $7, payment_method_id = $8,
                  subtotal_cents = $9, total_cents = $9, private_note = $10, version = version + 1, updated_by = app_auth.uid()
            where id = $1 and company_id = $2`,
          [id, companyId, type, e.refNo, e.txnDate, e.payeeId, e.paymentAccountId, e.paymentMethodId ?? null, total, e.privateNote],
        );
        await rewritePurchase(tx, companyId, id, e.txnDate, lines, entries);
        return;
      }

      const v = input as z.output<typeof billInput> & z.output<typeof vendorCreditInput>;
      await vendorOrThrow(tx, companyId, v.vendorId);
      if (used > 0 && cur.contact_id !== v.vendorId) throw new UserError(`${(used / 100).toFixed(2)} of it has already been ${noun}, so its vendor can't change`, "vendorId");
      if (total < used) throw new UserError(`${(used / 100).toFixed(2)} has already been ${noun}, so the total can't go below that`, "lines");
      const docNumber = v.docNumber?.trim() || null;
      if (kind === "bill" && docNumber) {
        const dup = await tx.query(`select 1 from transactions where company_id = $1 and contact_id = $2 and txn_type = 'bill' and doc_number = $3 and voided_at is null and id <> $4`, [companyId, v.vendorId, docNumber, id]);
        if (dup.rows.length) throw new UserError("You already entered a bill with this number from this vendor", "docNumber");
      }
      const ap = await systemAccountId(tx, companyId, "accounts_payable");
      const entries = postPurchase({ creditAccountId: ap, contactId: v.vendorId, lines, reverse: kind === "vendor_credit" });
      const balance = total - used;
      const status = kind === "vendor_credit" ? (balance === 0 ? "closed" : "open") : balance === 0 ? "paid" : used > 0 ? "partial" : "open";
      await tx.query(
        `update transactions set doc_number = $3, txn_date = $4, due_date = $5, contact_id = $6, terms_id = $7, subtotal_cents = $8, total_cents = $8,
                balance_cents = $9, status = $10, private_note = $11, version = version + 1, updated_by = app_auth.uid()
          where id = $1 and company_id = $2`,
        [id, companyId, docNumber, v.txnDate, kind === "bill" ? v.dueDate : null, v.vendorId, kind === "bill" ? v.termsId ?? null : null, total, balance, status, v.privateNote],
      );
      await rewritePurchase(tx, companyId, id, v.txnDate, lines, entries);
    } catch (e) {
      if (String((e as Error)?.message).includes("is reconciled")) throw new UserError("This transaction is reconciled, so its date, amount and account can't change. You can still change its categories and notes, or undo the reconciliation first.");
      closedOr(e);
    }
  });
}

export const moneyInInput = z.object({
  /** who it came from; optional */
  payeeId: uuid.nullable().optional().transform((v) => v ?? null),
  txnDate: isoDate,
  refNo: optText(40),
  privateNote: optText(4000),
  lines: z.array(purchaseLineInput).min(1, "Add at least one line").max(500, "That's too many lines"),
});

/**
 * change money that came in from a bank line and was split across categories: a card credit (a
 * refund on a card) or a bank deposit filed from the statement. The account is the statement's, so
 * it stays; while the bank line still points at it the amount stays too. Categories, who it came
 * from, the date (unless reconciled) and notes can change.
 */
export async function updateMoneyIn(db: DbWithTx, companyId: string, id: string, raw: z.input<typeof moneyInInput>, override: Override = noOverride, version?: number | null) {
  const input = moneyInInput.parse(raw);
  if (input.lines.some((l) => l.kind !== "category")) throw new UserError("Money in is split by category only", "lines");
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      await assertVersion(tx, companyId, id, version);
      const cur = (await tx.query<{ txn_type: string; voided_at: string | null; account_id: string; total_cents: string; from_bank: boolean; categories: boolean }>(
        `select txn_type, voided_at, account_id, total_cents,
                exists (select 1 from bank_feed_txns f where f.company_id = t.company_id
                         and (f.resolved_transaction_id = t.id or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = f.id and m.transaction_id = t.id))) as from_bank,
                exists (select 1 from transaction_lines l where l.transaction_id = t.id and l.line_kind = 'category') as categories
           from transactions t where id = $1 and company_id = $2 for update`,
        [id, companyId],
      )).rows[0];
      if (!cur || !(cur.txn_type === "cc_credit" || (cur.txn_type === "deposit" && cur.categories))) throw new UserError("That no longer exists");
      if (cur.voided_at) throw new UserError("A void transaction can't be changed");
      if (input.payeeId && !(await tx.query(`select 1 from contacts where id = $1 and company_id = $2`, [input.payeeId, companyId])).rows.length) throw new UserError("That name no longer exists", "payeeId");
      const lines = await resolvePurchaseLines(tx, companyId, input.lines);
      const total = lines.reduce((s, l) => s + l.amountCents, 0);
      if (total <= 0) throw new UserError("The total must be above zero", "lines");
      if (cur.from_bank && total !== Number(cur.total_cents)) {
        throw new UserError(`The categories must add up to ${(Number(cur.total_cents) / 100).toFixed(2)}, the amount on the bank line. They come to ${(total / 100).toFixed(2)}.`, "lines");
      }
      const entries = postPurchase({ creditAccountId: cur.account_id, contactId: input.payeeId, lines, reverse: true });
      await tx.query(
        `update transactions set doc_number = $3, txn_date = $4, contact_id = $5, subtotal_cents = $6, total_cents = $6, private_note = $7, version = version + 1, updated_by = app_auth.uid()
          where id = $1 and company_id = $2`,
        [id, companyId, input.refNo, input.txnDate, input.payeeId, total, input.privateNote],
      );
      await rewritePurchase(tx, companyId, id, input.txnDate, lines, entries);
    } catch (e) {
      if (!(e instanceof UserError) && String((e as Error)?.message).includes("is reconciled")) throw new UserError("This is reconciled, so its date and amount stay as they were. You can still change its categories and notes, or undo the reconciliation first.");
      closedOr(e);
    }
  });
}

async function rewritePurchase(tx: Queryable, companyId: string, id: string, date: string, lines: PurchaseLine[], entries: Entry[]) {
  await tx.query(`delete from ledger_entries where transaction_id = $1`, [id]);
  await tx.query(`delete from transaction_lines where transaction_id = $1`, [id]);
  await writePurchaseLines(tx, companyId, id, date, lines, entries);
}
