import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { DEBIT_NORMAL, UserError, type AccountType } from "./lists";
import { assertVersion } from "./stale";
import { createTransfer, updateJournalEntry, updateTransfer } from "./accounting";
import { createExpense, postPurchase, resolvePurchaseLines, updateMoneyIn, updatePurchase, writePurchaseLines } from "./purchases";

type DbWithTx = Pick<Db, "transaction">;
type Override = (tx: Queryable) => Promise<void>;
const noOverride: Override = async () => {};
const within = (tx: Queryable): DbWithTx => ({ transaction: (fn) => fn(tx) });

/**
 * S15 register rows edited in place. A row can be changed right in the register when it touches
 * one other account: a one-category expense or money in, a transfer, or a two-line journal entry.
 * Anything with more lines (an invoice, a bill, a payment, a split) opens its own form instead.
 * Saving goes through the same update services as the full forms, with the same version check,
 * closing-date password, reconciliation and bank-line rules.
 */
export type RowKind = "expense" | "money_in" | "transfer" | "journal";
export type RowEdit = {
  kind: RowKind;
  version: number;
  date: string;
  refNo: string | null;
  payeeId: string | null;
  otherAccountId: string;
  memo: string | null;
  /** the amount on this account's side; `debit` says which side */
  amountCents: number;
  debit: boolean;
};

/** in-place edit details for the rows of one register that can be edited there; others are left out */
export async function registerEdits(db: Queryable, companyId: string, accountId: string, txnIds: string[]): Promise<Record<string, RowEdit>> {
  if (txnIds.length === 0) return {};
  const t = await db.query<{ id: string; txn_type: string; version: number; txn_date: string; doc_number: string | null; contact_id: string | null; account_id: string | null;
    to_account_id: string | null; total_cents: string; private_note: string | null; voided: boolean }>(
    `select id, txn_type, version, txn_date::text as txn_date, doc_number, contact_id, account_id, to_account_id, total_cents, private_note, voided_at is not null as voided
       from transactions where company_id = $1 and id = any($2::uuid[])`,
    [companyId, txnIds],
  );
  const l = await db.query<{ transaction_id: string; line_kind: string; account_id: string | null; amount_cents: string; side: "debit" | "credit" | null; description: string | null; contact_id: string | null }>(
    `select transaction_id, line_kind, account_id, amount_cents, side, description, contact_id from transaction_lines
      where company_id = $1 and transaction_id = any($2::uuid[]) order by line_no`,
    [companyId, txnIds],
  );
  const lines = new Map<string, typeof l.rows>();
  for (const x of l.rows) lines.set(x.transaction_id, [...(lines.get(x.transaction_id) ?? []), x]);
  const out: Record<string, RowEdit> = {};
  for (const x of t.rows) {
    if (x.voided) continue;
    const ls = lines.get(x.id) ?? [];
    const base = { version: Number(x.version), date: x.txn_date, refNo: x.doc_number, payeeId: x.contact_id, memo: x.private_note };
    const one = ls.length === 1 && ls[0].line_kind === "category" && ls[0].account_id && Number(ls[0].amount_cents) > 0 ? ls[0] : null;
    if (["expense", "check", "cc_charge"].includes(x.txn_type) && x.account_id === accountId && one) {
      out[x.id] = { ...base, kind: "expense", otherAccountId: one.account_id!, amountCents: Number(one.amount_cents), debit: false };
    } else if (["deposit", "cc_credit"].includes(x.txn_type) && x.account_id === accountId && one) {
      out[x.id] = { ...base, kind: "money_in", otherAccountId: one.account_id!, amountCents: Number(one.amount_cents), debit: true };
    } else if (x.txn_type === "transfer" && x.account_id && x.to_account_id && (x.account_id === accountId || x.to_account_id === accountId)) {
      const from = x.account_id === accountId;
      out[x.id] = { ...base, kind: "transfer", refNo: null, payeeId: null, otherAccountId: from ? x.to_account_id : x.account_id, amountCents: Number(x.total_cents), debit: !from };
    } else if (x.txn_type === "journal_entry" && ls.length === 2 && ls.every((j) => j.line_kind === "journal")) {
      const mine = ls.find((j) => j.account_id === accountId);
      const other = ls.find((j) => j !== mine);
      if (!mine || !other?.account_id || other.account_id === accountId || mine.contact_id || other.contact_id) continue;
      out[x.id] = { ...base, kind: "journal", payeeId: null, memo: mine.description ?? x.private_note, otherAccountId: other.account_id, amountCents: Number(mine.amount_cents), debit: mine.side === "debit" };
    }
  }
  return out;
}

export const rowInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date"),
  refNo: z.string().trim().max(21, "Keep the number under 21 characters").optional().nullable().transform((v) => v || null),
  payeeId: z.string().uuid().optional().nullable().transform((v) => v ?? null),
  otherAccountId: z.string().uuid("Choose an account"),
  memo: z.string().trim().max(4000).optional().nullable().transform((v) => v || null),
  /** amounts typed in the register's two columns: exactly one is filled */
  increaseCents: z.number().int().nonnegative().max(99_999_999_999_99, "That amount is too large").nullable().optional().transform((v) => v ?? 0),
  decreaseCents: z.number().int().nonnegative().max(99_999_999_999_99, "That amount is too large").nullable().optional().transform((v) => v ?? 0),
});
export type RowInput = z.input<typeof rowInput>;

async function accountOf(tx: Queryable, companyId: string, id: string) {
  const a = (await tx.query<{ id: string; account_type: AccountType; is_active: boolean; name: string }>(
    `select id, account_type, is_active, name from accounts where id = $1 and company_id = $2`, [id, companyId])).rows[0];
  return a ?? null;
}

/** which side of this account the typed amount is on: true = debited */
function side(type: AccountType, i: z.output<typeof rowInput>) {
  if (i.increaseCents > 0 && i.decreaseCents > 0) throw new UserError("Enter the amount in one column, not both", "amount");
  const amount = i.increaseCents || i.decreaseCents;
  if (!amount) throw new UserError("Enter an amount", "amount");
  const increase = i.increaseCents > 0;
  return { amount, debit: DEBIT_NORMAL.has(type) ? increase : !increase };
}

/**
 * Save a register row: `txnId` null adds one (bank and card registers), else changes the row in
 * place. `version` is what the row showed when editing began.
 */
export async function saveRegisterRow(db: DbWithTx, companyId: string, accountId: string, txnId: string | null, raw: RowInput, override: Override = noOverride, version?: number | null): Promise<string> {
  const i = rowInput.parse(raw);
  return db.transaction(async (tx) => {
    const acct = await accountOf(tx, companyId, accountId);
    if (!acct) throw new UserError("That account no longer exists");
    if (i.otherAccountId === accountId) throw new UserError("Choose a different account than this one", "otherAccountId");
    const other = await accountOf(tx, companyId, i.otherAccountId);
    if (!other) throw new UserError("Choose an account", "otherAccountId");
    const { amount, debit } = side(acct.account_type, i);

    if (!txnId) return addRow(tx, companyId, acct, other, i, amount, debit, override);

    const cur = (await registerEdits(tx, companyId, accountId, [txnId]))[txnId];
    if (!cur) {
      // gone, voided, or changed into something with more lines since the page loaded
      await assertVersion(tx, companyId, txnId, version);
      throw new UserError("This one can't be changed here any more. Open it to edit it.");
    }
    const was = (await tx.query<{ payment_method_id: string | null; txn_type: string; description: string | null; private_note: string | null; is_adjusting: boolean }>(
      `select t.payment_method_id, t.txn_type, t.private_note, t.is_adjusting, (select description from transaction_lines l where l.transaction_id = t.id order by line_no limit 1) as description
         from transactions t where t.id = $1`, [txnId])).rows[0];
    const line = { kind: "category" as const, accountId: i.otherAccountId, amountCents: amount, description: was.description, itemId: null, qty: null, rateCents: null };

    if (cur.kind === "expense") {
      if (debit) throw new UserError(`This is money out of ${acct.name}. To record money coming in, add a new row instead.`, "amount");
      await updatePurchase(within(tx), companyId, txnId, "expense", {
        payeeId: i.payeeId, paymentAccountId: accountId, txnDate: i.date, asCheck: was.txn_type === "check", paymentMethodId: was.payment_method_id,
        refNo: i.refNo, privateNote: i.memo, lines: [line],
      }, override, version);
    } else if (cur.kind === "money_in") {
      if (!debit) throw new UserError(`This is money into ${acct.name}. To record money going out, add a new row instead.`, "amount");
      await updateMoneyIn(within(tx), companyId, txnId, { payeeId: i.payeeId, txnDate: i.date, refNo: i.refNo, privateNote: i.memo, lines: [line] }, override, version);
    } else if (cur.kind === "transfer") {
      await updateTransfer(within(tx), companyId, txnId, {
        fromAccountId: debit ? i.otherAccountId : accountId, toAccountId: debit ? accountId : i.otherAccountId, amountCents: amount, txnDate: i.date, memo: i.memo ?? undefined,
      }, override, version);
    } else {
      const lines = (await tx.query<{ account_id: string; description: string | null }>(
        `select account_id, description from transaction_lines where transaction_id = $1 and line_kind = 'journal' order by line_no`, [txnId])).rows;
      await updateJournalEntry(within(tx), companyId, txnId, {
        txnDate: i.date, docNumber: i.refNo ?? undefined, memo: was.private_note ?? undefined, isAdjusting: was.is_adjusting,
        lines: lines.map((l) => {
          const mine = l.account_id === accountId;
          const d = mine ? debit : !debit;
          return { accountId: mine ? accountId : i.otherAccountId, debitCents: d ? amount : 0, creditCents: d ? 0 : amount, contactId: null, description: (mine ? i.memo : l.description) ?? undefined };
        }),
      }, override, version);
    }
    return txnId;
  });
}

/** a new row in a bank or card register: to another bank or card it's a transfer, otherwise an expense or money in */
async function addRow(tx: Queryable, companyId: string, acct: { id: string; account_type: AccountType; name: string; is_active: boolean },
  other: { id: string; account_type: AccountType; is_active: boolean; name: string }, i: z.output<typeof rowInput>, amount: number, debit: boolean, override: Override): Promise<string> {
  if (acct.account_type !== "bank" && acct.account_type !== "credit_card") throw new UserError("Add rows here in bank and card accounts. For this account, use a journal entry.");
  if (!acct.is_active) throw new UserError(`${acct.name} is inactive. Make it active to add to it.`);
  if (!other.is_active) throw new UserError(`${other.name} is inactive`, "otherAccountId");
  if (other.account_type === "accounts_receivable" || other.account_type === "accounts_payable") {
    throw new UserError(`${other.name} needs a customer or vendor on each line. Use an invoice, bill or payment for it.`, "otherAccountId");
  }
  if (other.account_type === "bank" || other.account_type === "credit_card") {
    return createTransfer(within(tx), companyId, {
      fromAccountId: debit ? other.id : acct.id, toAccountId: debit ? acct.id : other.id, amountCents: amount, txnDate: i.date, memo: i.memo ?? undefined,
    }, override);
  }
  const line = { kind: "category" as const, accountId: other.id, amountCents: amount, description: null, itemId: null, qty: null, rateCents: null };
  if (!debit) {
    return createExpense(within(tx), companyId, { payeeId: i.payeeId, paymentAccountId: acct.id, txnDate: i.date, refNo: i.refNo, privateNote: i.memo, lines: [line] }, override);
  }
  // money in: a deposit to the bank, or a credit (a refund) on a card
  try {
    await override(tx);
    if (i.payeeId && !(await tx.query(`select 1 from contacts where id = $1 and company_id = $2`, [i.payeeId, companyId])).rows.length) throw new UserError("That name no longer exists", "payeeId");
    const lines = await resolvePurchaseLines(tx, companyId, [line]);
    const entries = postPurchase({ creditAccountId: acct.id, contactId: i.payeeId, lines, reverse: true });
    const t = await tx.query<{ id: string }>(
      `insert into transactions (company_id, txn_type, doc_number, txn_date, contact_id, account_id, subtotal_cents, total_cents, balance_cents, status, private_note, created_by, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$7,0,'closed',$8,app_auth.uid(),app_auth.uid()) returning id`,
      [companyId, acct.account_type === "credit_card" ? "cc_credit" : "deposit", i.refNo, i.date, i.payeeId, acct.id, amount, i.memo],
    );
    await writePurchaseLines(tx, companyId, t.rows[0].id, i.date, lines, entries);
    return t.rows[0].id;
  } catch (e) {
    if (e instanceof UserError) throw e;
    if (String((e as Error)?.message).includes("books are closed")) throw new UserError("That date is in a closed period. Enter the closing password to change it.", "closingPassword");
    throw e;
  }
}
