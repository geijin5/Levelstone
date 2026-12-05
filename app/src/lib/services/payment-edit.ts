import { z } from "zod";
import { assertVersion } from "./stale";
import type { Db, Queryable } from "@/lib/db/core";
import { assertBalanced, postPayment } from "@/lib/ledger/post";
import { systemAccountId } from "./company";
import { UserError } from "./lists";
import type { Override } from "./accounting";
import { friendlyDbError, insertEntries, paymentInput, refreshInvoiceBalance, type PaymentInput } from "./transactions";

// Edit after saving for the money-movement documents: customer payments (S23), bill payments (S31)
// and bank deposits (S37). Each one's applications are released, then re-made from the new input,
// and the ledger lines are rewritten, all in one database transaction.

type DbWithTx = Pick<Db, "transaction">;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const noOverride: Override = async () => {};
const money = (c: number) => `$${(c / 100).toFixed(2)}`;

function fail(e: unknown): never {
  if (e instanceof UserError) throw e;
  const msg = String((e as Error)?.message);
  if (msg.includes("books are closed")) throw new UserError("That date is in a closed period. Enter the closing password to change it.", "closingPassword");
  if (msg.includes("is reconciled")) throw new UserError("This transaction is reconciled, so its date, amount and account can't change. You can still change its notes, or undo the reconciliation first.");
  friendlyDbError(e);
}

type Current = { txn_type: string; voided_at: string | null; total_cents: string; account_id: string; contact_id: string | null; from_bank: boolean; deposit_date: string | null; clearing: boolean };

/** the saved document, locked, with what ties it down */
async function current(tx: Queryable, companyId: string, id: string, type: string, noun: string): Promise<Current> {
  const r = (await tx.query<Current>(
    `select t.txn_type, t.voided_at, t.total_cents, t.account_id, t.contact_id,
            exists (select 1 from bank_feed_txns f where f.company_id = t.company_id
                     and (f.resolved_transaction_id = t.id or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = f.id and m.transaction_id = t.id))) as from_bank,
            (select d.txn_date::text from transaction_links l join transactions d on d.id = l.from_transaction_id
              where l.to_transaction_id = t.id and l.link_type = 'deposit_item' and d.voided_at is null limit 1) as deposit_date,
            coalesce((select a.system_role = 'stripe_clearing' from accounts a where a.id = t.account_id), false) as clearing
       from transactions t where t.id = $1 and t.company_id = $2 and t.txn_type = $3 for update of t`,
    [id, companyId, type],
  )).rows[0];
  if (!r) throw new UserError(`That ${noun} no longer exists`);
  if (r.voided_at) throw new UserError(`A void ${noun} can't be changed`);
  return r;
}

/** amount and account follow the bank line, the deposit, or the card processor */
function guardMoved(cur: Current, total: number, accountId: string, what: string) {
  if (Number(cur.total_cents) === total && cur.account_id === accountId) return;
  if (cur.from_bank) throw new UserError(`This came from a line on your bank statement, so its amount and account follow the bank. Change the ${what} here, or undo the line on Banking to re-file it.`, "amountCents");
  if (cur.deposit_date) throw new UserError("This money is in a bank deposit, so its amount and where it went can't change. Take it out of the deposit first.", "amountCents");
  if (cur.clearing) throw new UserError("This came in as a card payment, so its amount and account follow the card processor.", "amountCents");
}

/** take a document's applications off, and bring the invoices or bills they paid back up */
async function release(tx: Queryable, id: string, linkType: string): Promise<void> {
  const gone = await tx.query<{ to_transaction_id: string }>(
    `delete from transaction_links where from_transaction_id = $1 and link_type = $2 returning to_transaction_id`,
    [id, linkType],
  );
  if (linkType === "deposit_item") {
    if (gone.rows.length) await tx.query(`update transactions set status = 'open' where id = any($1::uuid[])`, [gone.rows.map((g) => g.to_transaction_id)]);
  } else {
    for (const g of gone.rows) await refreshInvoiceBalance(tx, g.to_transaction_id);
  }
}

// ---------------------------------------------------------------------------
// customer payment (S23)
// ---------------------------------------------------------------------------

/** change a received payment: date, method, reference, amount, where it went, and which invoices it pays */
export async function updatePayment(db: DbWithTx, companyId: string, id: string, raw: PaymentInput, override: Override = noOverride, version?: number | null): Promise<void> {
  const input = paymentInput.parse(raw);
  const apps = input.applications.filter((a) => a.amountCents > 0);
  const applied = apps.reduce((s, a) => s + a.amountCents, 0);
  if (applied > input.amountCents) throw new UserError("You've applied more than the amount received", "amountCents");
  if (new Set(apps.map((a) => a.invoiceId)).size !== apps.length) throw new UserError("An invoice is listed twice");
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      await assertVersion(tx, companyId, id, version);
      const cur = await current(tx, companyId, id, "payment", "payment");
      // a refund booked against it (from Stripe) depends on its amounts staying as they are
      if ((await tx.query(`select 1 from transaction_links where to_transaction_id = $1 and link_type = 'refund_of'`, [id])).rows.length) {
        throw new UserError("Part of this payment was refunded through Stripe, and the refund is recorded against it, so it can’t be changed.");
      }
      guardMoved(cur, input.amountCents, input.depositToAccountId, "invoices it pays");
      if ((cur.deposit_date || cur.from_bank || cur.clearing) && cur.contact_id !== input.customerId) throw new UserError("This payment is tied to a deposit, bank line or card payment, so its customer can't change", "customerId");
      if (cur.deposit_date && input.txnDate > cur.deposit_date) throw new UserError("The payment date can't be after the deposit it's in", "txnDate");
      const dep = (await tx.query<{ account_type: string; system_role: string | null }>(
        `select account_type, system_role from accounts where id = $1 and company_id = $2 and is_active`, [input.depositToAccountId, companyId],
      )).rows[0];
      const sameAcct = input.depositToAccountId === cur.account_id;
      if (!dep || !(dep.account_type === "bank" || dep.system_role === "undeposited_funds" || (sameAcct && dep.system_role === "stripe_clearing"))) {
        throw new UserError("Deposit to a bank account or to Payments to deposit", "depositToAccountId");
      }
      await release(tx, id, "payment_application");
      for (const a of apps) {
        const inv = (await tx.query<{ balance_cents: string; contact_id: string; doc_number: string | null }>(
          `select balance_cents, contact_id, doc_number from transactions where id = $1 and company_id = $2 and txn_type = 'invoice' and voided_at is null for update`,
          [a.invoiceId, companyId],
        )).rows[0];
        if (!inv || inv.contact_id !== input.customerId) throw new UserError("One of the invoices doesn't belong to this customer");
        if (a.amountCents > Number(inv.balance_cents)) throw new UserError(`Invoice ${inv.doc_number ?? ""} only has ${money(Number(inv.balance_cents))} left to pay`.replace("  ", " "));
      }
      const ar = await systemAccountId(tx, companyId, "accounts_receivable");
      await tx.query(`delete from ledger_entries where transaction_id = $1`, [id]);
      const status = cur.deposit_date ? "deposited" : dep.account_type === "bank" ? "deposited" : "open";
      await tx.query(
        `update transactions set doc_number = $3, txn_date = $4, contact_id = $5, account_id = $6, payment_method_id = $7, total_cents = $8, balance_cents = $9,
                status = $10, private_note = $11, version = version + 1, updated_by = app_auth.uid()
          where id = $1 and company_id = $2`,
        [id, companyId, input.refNo || null, input.txnDate, input.customerId, input.depositToAccountId, input.paymentMethodId ?? null,
         input.amountCents, input.amountCents - applied, status, input.memo || null],
      );
      await insertEntries(tx, companyId, id, input.txnDate, postPayment({ arAccountId: ar, depositToAccountId: input.depositToAccountId, contactId: input.customerId, amountCents: input.amountCents }), new Map());
      for (const a of apps) {
        await tx.query(
          `insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'payment_application',$4)`,
          [companyId, id, a.invoiceId, a.amountCents],
        );
        await refreshInvoiceBalance(tx, a.invoiceId);
      }
    } catch (e) {
      fail(e);
    }
  });
}

// ---------------------------------------------------------------------------
// bill payment (S31)
// ---------------------------------------------------------------------------

export const billPaymentEdit = z.object({
  paymentAccountId: z.string().uuid("Choose the account you paid from"),
  txnDate: isoDate,
  paymentMethodId: z.string().uuid().nullable().optional(),
  checkNo: z.string().trim().max(21).optional().nullable(),
  memo: z.string().max(4000).optional().nullable(),
  bills: z.array(z.object({ billId: z.string().uuid(), payCents: z.number().int().nonnegative() })).max(500),
});

/** change a bill payment: its date, account, check number, and how much goes to each of the vendor's bills */
export async function updateBillPayment(db: DbWithTx, companyId: string, id: string, raw: z.input<typeof billPaymentEdit>, override: Override = noOverride, version?: number | null): Promise<void> {
  const input = billPaymentEdit.parse(raw);
  const rows = input.bills.filter((b) => b.payCents > 0);
  if (new Set(rows.map((r) => r.billId)).size !== rows.length) throw new UserError("A bill is listed twice", "bills");
  const total = rows.reduce((s, r) => s + r.payCents, 0);
  if (total === 0) throw new UserError("Enter an amount on at least one bill. To undo the payment altogether, void it.", "bills");
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      await assertVersion(tx, companyId, id, version);
      const cur = await current(tx, companyId, id, "bill_payment", "bill payment");
      guardMoved(cur, total, input.paymentAccountId, "bills it pays");
      const acct = (await tx.query<{ account_type: string }>(`select account_type from accounts where id = $1 and company_id = $2 and is_active`, [input.paymentAccountId, companyId])).rows[0];
      if (!acct || !(acct.account_type === "bank" || acct.account_type === "credit_card")) throw new UserError("Pay from a bank account or credit card", "paymentAccountId");
      await release(tx, id, "payment_application");
      for (const r of rows) {
        const b = (await tx.query<{ balance_cents: string; contact_id: string; doc_number: string | null; txn_date: string }>(
          `select balance_cents, contact_id, doc_number, txn_date::text as txn_date from transactions where id = $1 and company_id = $2 and txn_type = 'bill' and voided_at is null for update`,
          [r.billId, companyId],
        )).rows[0];
        if (!b || b.contact_id !== cur.contact_id) throw new UserError("One of those bills isn't this vendor's, or was voided. Reload and try again.", "bills");
        if (r.payCents > Number(b.balance_cents)) throw new UserError(`Bill ${b.doc_number ?? "without a number"} only has ${money(Number(b.balance_cents))} left to pay`, "bills");
        if (b.txn_date > input.txnDate) throw new UserError("The payment date can't be before the bills it pays", "txnDate");
      }
      const ap = await systemAccountId(tx, companyId, "accounts_payable");
      await tx.query(`delete from ledger_entries where transaction_id = $1`, [id]);
      await tx.query(
        `update transactions set doc_number = $3, txn_date = $4, account_id = $5, payment_method_id = $6, total_cents = $7, private_note = $8,
                version = version + 1, updated_by = app_auth.uid()
          where id = $1 and company_id = $2`,
        [id, companyId, acct.account_type === "bank" ? input.checkNo?.trim() || null : null, input.txnDate, input.paymentAccountId, input.paymentMethodId ?? null, total, input.memo || null],
      );
      await insertEntries(tx, companyId, id, input.txnDate, assertBalanced([
        { accountId: ap, debitCents: total, creditCents: 0, contactId: cur.contact_id },
        { accountId: input.paymentAccountId, debitCents: 0, creditCents: total, contactId: cur.contact_id },
      ]), new Map());
      for (const r of rows) {
        await tx.query(
          `insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'payment_application',$4)`,
          [companyId, id, r.billId, r.payCents],
        );
        await refreshInvoiceBalance(tx, r.billId);
      }
    } catch (e) {
      fail(e);
    }
  });
}

// ---------------------------------------------------------------------------
// bank deposit (S37)
// ---------------------------------------------------------------------------

export const depositEdit = z.object({
  accountId: z.string().uuid("Choose the bank account"),
  txnDate: isoDate,
  memo: z.string().max(4000).optional().nullable(),
  itemIds: z.array(z.string().uuid()).min(1, "Keep at least one payment in the deposit. To undo it altogether, void it.").max(500),
});

/** change a deposit: its date, bank account, memo, and which waiting payments are in it */
export async function updateDeposit(db: DbWithTx, companyId: string, id: string, raw: z.input<typeof depositEdit>, override: Override = noOverride, version?: number | null): Promise<void> {
  const input = depositEdit.parse(raw);
  const ids = [...new Set(input.itemIds)];
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      await assertVersion(tx, companyId, id, version);
      const cur = await current(tx, companyId, id, "deposit", "deposit");
      // a deposit filed from a bank line is split by category, not made of payments: it has its own editor
      if ((await tx.query(`select 1 from transaction_lines where transaction_id = $1 and line_kind = 'category' limit 1`, [id])).rows.length) {
        throw new UserError("This deposit came from a bank line and is split by category, not made of payments. Change its categories instead.");
      }
      const bank = (await tx.query<{ account_type: string }>(`select account_type from accounts where id = $1 and company_id = $2 and is_active`, [input.accountId, companyId])).rows[0];
      if (bank?.account_type !== "bank") throw new UserError("Choose the bank account the money went into", "accountId");
      await release(tx, id, "deposit_item");
      const uf = await systemAccountId(tx, companyId, "undeposited_funds");
      const items = await tx.query<{ id: string; total_cents: string; contact_id: string | null; txn_date: string }>(
        `select t.id, t.total_cents, t.contact_id, t.txn_date::text as txn_date from transactions t
          where t.company_id = $1 and t.id = any($2::uuid[]) and t.account_id = $3 and t.voided_at is null and t.txn_type in ('payment','sales_receipt')
            and not exists (select 1 from transaction_links l where l.to_transaction_id = t.id and l.link_type = 'deposit_item')
          for update`,
        [companyId, ids, uf],
      );
      if (items.rows.length !== ids.length) throw new UserError("One of those payments was deposited elsewhere or changed. Reload and try again.");
      if (items.rows.some((i) => i.txn_date > input.txnDate)) throw new UserError("The deposit date can't be before the payments in it", "txnDate");
      const total = items.rows.reduce((s, i) => s + Number(i.total_cents), 0);
      guardMoved(cur, total, input.accountId, "memo");
      await tx.query(`delete from ledger_entries where transaction_id = $1`, [id]);
      await tx.query(
        `update transactions set txn_date = $3, account_id = $4, total_cents = $5, private_note = $6, version = version + 1, updated_by = app_auth.uid()
          where id = $1 and company_id = $2`,
        [id, companyId, input.txnDate, input.accountId, total, input.memo || null],
      );
      await insertEntries(tx, companyId, id, input.txnDate, assertBalanced([
        { accountId: input.accountId, debitCents: total, creditCents: 0 },
        ...items.rows.map((i) => ({ accountId: uf, debitCents: 0, creditCents: Number(i.total_cents), contactId: i.contact_id })),
      ]), new Map());
      for (const i of items.rows) {
        await tx.query(`insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'deposit_item',$4)`, [companyId, id, i.id, i.total_cents]);
        await tx.query(`update transactions set status = 'deposited' where id = $1`, [i.id]);
      }
    } catch (e) {
      fail(e);
    }
  });
}
