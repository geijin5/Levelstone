import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { postInvoice } from "@/lib/ledger/post";
import { systemAccountId } from "./company";
import { UserError } from "./lists";
import { insertEntries } from "./transactions";
import { postPurchase, writePurchaseLines, type PurchaseLine } from "./purchases";

/**
 * What a customer owed you, or you owed a vendor, on the day these books start. It becomes an
 * ordinary open invoice or bill dated "as of", so it can be paid, aged, edited or voided like any
 * other. The other side is Opening balance equity: the income or expense was earned before these
 * books, so it doesn't belong in this period's profit.
 */
export const openingInput = z
  .object({
    amountCents: z.number().int("Enter an amount").positive("Enter an amount above zero").max(99_999_999_999_99, "That amount is too large"),
    asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date it was owed as of"),
  })
  .nullable()
  .optional()
  .transform((v) => v ?? null);
export type OpeningInput = z.input<typeof openingInput>;

export const OPENING_LINE = "Opening balance";
const ITEM_NAME = "Opening balance";

function closed(e: unknown): never {
  if (e instanceof UserError) throw e;
  const msg = String((e as Error)?.message ?? e);
  if (msg.includes("books are closed")) throw new UserError("That date is in a closed period. Pick a date after the closing date.", "openingAsOf");
  throw e;
}

/** the service an opening invoice is written with: posts to Opening balance equity, made the first time it's needed */
async function openingItem(tx: Queryable, companyId: string, obe: string): Promise<string> {
  const mine = await tx.query<{ id: string }>(
    `select id from items where company_id = $1 and income_account_id = $2 and lower(name) = lower($3) limit 1`,
    [companyId, obe, ITEM_NAME],
  );
  if (mine.rows[0]) return mine.rows[0].id;
  const taken = await tx.query(`select 1 from items where company_id = $1 and lower(name) = lower($2)`, [companyId, ITEM_NAME]);
  const name = taken.rows.length ? `${ITEM_NAME} (starting books)` : ITEM_NAME;
  const r = await tx.query<{ id: string }>(
    `insert into items (company_id, item_type, name, sales_description, income_account_id, taxable)
     values ($1,'service',$2,'What a customer owed when these books started',$3,false)
     on conflict do nothing returning id`,
    [companyId, name, obe],
  );
  if (r.rows[0]) return r.rows[0].id;
  throw new UserError(`An item named “${name}” already exists and posts somewhere else. Rename it, then try again.`);
}

/** an open invoice for what the customer owed as of a date. Call inside the transaction that made the customer. */
export async function customerOpeningBalance(tx: Queryable, companyId: string, customerId: string, raw: OpeningInput): Promise<string | null> {
  const o = openingInput.parse(raw);
  if (!o) return null;
  try {
    const ar = await systemAccountId(tx, companyId, "accounts_receivable");
    const obe = await systemAccountId(tx, companyId, "opening_balance_equity");
    const itemId = await openingItem(tx, companyId, obe);
    const lines = [{ lineNo: 1, itemId, incomeAccountId: obe, description: OPENING_LINE, qty: "1", rate: String(o.amountCents), amountCents: o.amountCents }];
    const entries = postInvoice({ arAccountId: ar, contactId: customerId, lines });
    const docNumber = (await tx.query<{ n: string }>(`select next_doc_number($1, 'invoice') as n`, [companyId])).rows[0].n;
    const t = await tx.query<{ id: string }>(
      `insert into transactions (company_id, txn_type, doc_number, txn_date, due_date, contact_id, account_id, subtotal_cents, total_cents, balance_cents,
                                 status, private_note, details, created_by, updated_by)
       values ($1,'invoice',$2,$3,$3,$4,$5,$6,$6,$6,'open',$7,'{"opening_balance":true}'::jsonb,app_auth.uid(),app_auth.uid()) returning id`,
      [companyId, docNumber, o.asOf, customerId, ar, o.amountCents, `Owed when these books started (${o.asOf})`],
    );
    const id = t.rows[0].id;
    const l = await tx.query<{ id: string }>(
      `insert into transaction_lines (company_id, transaction_id, line_no, line_kind, item_id, account_id, description, qty, rate_cents, amount_cents)
       values ($1,$2,1,'item',$3,$4,$5,1,$6,$7) returning id`,
      [companyId, id, itemId, obe, OPENING_LINE, String(o.amountCents), o.amountCents],
    );
    await insertEntries(tx, companyId, id, o.asOf, entries, new Map([[1, l.rows[0].id]]));
    return id;
  } catch (e) {
    closed(e);
  }
}

/** an open bill for what you owed the vendor as of a date. Call inside the transaction that made the vendor. */
export async function vendorOpeningBalance(tx: Queryable, companyId: string, vendorId: string, raw: OpeningInput): Promise<string | null> {
  const o = openingInput.parse(raw);
  if (!o) return null;
  try {
    const ap = await systemAccountId(tx, companyId, "accounts_payable");
    const obe = await systemAccountId(tx, companyId, "opening_balance_equity");
    const lines: PurchaseLine[] = [{ lineNo: 1, kind: "category", accountId: obe, itemId: null, description: OPENING_LINE, qty: null, rate: null, amountCents: o.amountCents }];
    const entries = postPurchase({ creditAccountId: ap, contactId: vendorId, lines });
    const t = await tx.query<{ id: string }>(
      `insert into transactions (company_id, txn_type, txn_date, due_date, contact_id, account_id, subtotal_cents, total_cents, balance_cents,
                                 status, private_note, details, created_by, updated_by)
       values ($1,'bill',$2,$2,$3,$4,$5,$5,$5,'open',$6,'{"opening_balance":true}'::jsonb,app_auth.uid(),app_auth.uid()) returning id`,
      [companyId, o.asOf, vendorId, ap, o.amountCents, `Owed when these books started (${o.asOf})`],
    );
    await writePurchaseLines(tx, companyId, t.rows[0].id, o.asOf, lines, entries);
    return t.rows[0].id;
  } catch (e) {
    closed(e);
  }
}
