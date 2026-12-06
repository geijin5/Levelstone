import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { companyToday, systemAccountId } from "@/lib/services/company";
import { createJournalEntry, createTransfer } from "@/lib/services/accounting";
import { createPayment, insertEntries, refreshInvoiceBalance } from "@/lib/services/transactions";
import { UserError } from "@/lib/services/lists";
import type { StripeApi } from "./connect";

/**
 * What happens to a card payment after it lands in Card processor clearing (see 0009_stripe_money_flow.sql):
 *   fee     → a journal entry, the fee account up and clearing down, dated with the payment
 *   refund  → a Refund to the customer (A/R up, clearing down); the invoice opens again by that much,
 *             after any unapplied credit the payment left is used up first
 *   payout  → a transfer from clearing to the bank account Stripe pays into, for the part of the
 *             payout that came from invoices paid here; if the bank sends it back, a transfer back
 *   dispute → (0010) what Stripe takes out is taken back like a refund, what it returns comes back
 *             as a payment on the invoice, and the dispute fee goes to the fee account
 * Each runs inside the webhook's database transaction, so it's all-or-nothing and retried by Stripe.
 */

const inTx = (tx: Queryable): Db => ({ query: (s, p) => tx.query(s, p), transaction: (fn) => fn(tx) });
const fmt = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ---------------------------------------------------------------------------
// which accounts
// ---------------------------------------------------------------------------

export type MoneyAccounts = { payoutAccountId: string; feeAccountId: string };

/** the bank account payouts go to and the expense for Stripe's fees: the business's choice, or sensible defaults */
export async function moneyAccounts(tx: Queryable, companyId: string, create = true): Promise<MoneyAccounts> {
  const pa = (await tx.query<{ payout_account_id: string | null; fee_account_id: string | null }>(
    `select payout_account_id, fee_account_id from payment_accounts where company_id = $1`, [companyId],
  )).rows[0];
  const ok = async (id: string | null | undefined, type: string) =>
    id ? (await tx.query(`select 1 from accounts where id = $1 and company_id = $2 and account_type = $3 and is_active`, [id, companyId, type])).rows.length > 0 : false;

  let payout = pa?.payout_account_id ?? null;
  if (!(await ok(payout, "bank"))) {
    payout = (await tx.query<{ id: string }>(
      `select id from accounts where company_id = $1 and account_type = 'bank' and is_active order by number nulls last, name limit 1`, [companyId],
    )).rows[0]?.id ?? null;
  }
  if (!payout) throw new Error("no active bank account to record the Stripe payout in");

  let fee = pa?.fee_account_id ?? null;
  if (!(await ok(fee, "expense"))) {
    fee = (await tx.query<{ id: string }>(
      `select id from accounts where company_id = $1 and account_type = 'expense' and detail_type = 'bank_charges' and is_active order by number nulls last, name limit 1`, [companyId],
    )).rows[0]?.id ?? null;
  }
  if (!fee && create) {
    fee = (await tx.query<{ id: string }>(
      `insert into accounts (company_id, name, account_type, detail_type) values ($1, 'Card processing fees', 'expense', 'bank_charges')
       on conflict do nothing returning id`, [companyId],
    )).rows[0]?.id ?? (await tx.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Card processing fees' and parent_id is null`, [companyId])).rows[0]?.id ?? null;
  }
  if (!fee) {
    if (create) throw new Error("no expense account for Stripe fees");
    fee = ""; // shown as "made when the first fee arrives"
  }
  return { payoutAccountId: payout, feeAccountId: fee };
}

export const moneyAccountsInput = z.object({ payoutAccountId: z.string().uuid("Choose a bank account"), feeAccountId: z.string().uuid("Choose an expense account") });

/** the admin's choice in Settings → Card payments (server only: payment_accounts isn't writable when signed in) */
export async function setMoneyAccounts(base: Queryable, companyId: string, raw: z.input<typeof moneyAccountsInput>) {
  const input = moneyAccountsInput.parse(raw);
  const types = (await base.query<{ id: string; account_type: string }>(
    `select id, account_type from accounts where company_id = $1 and is_active and id = any($2::uuid[])`, [companyId, [input.payoutAccountId, input.feeAccountId]],
  )).rows;
  if (types.find((a) => a.id === input.payoutAccountId)?.account_type !== "bank") throw new UserError("Payouts go to a bank account", "payoutAccountId");
  if (types.find((a) => a.id === input.feeAccountId)?.account_type !== "expense") throw new UserError("Choose an expense account for Stripe’s fees", "feeAccountId");
  await base.query(`update payment_accounts set payout_account_id = $2, fee_account_id = $3 where company_id = $1`, [companyId, input.payoutAccountId, input.feeAccountId]);
}

// ---------------------------------------------------------------------------
// fee
// ---------------------------------------------------------------------------

/** book Stripe's fee on a payment just recorded. Asks Stripe for the charge's balance transaction. */
export async function recordFee(
  tx: Queryable, stripe: StripeApi,
  p: { companyId: string; account: string; paymentIntentId: string; chargeId: string | null; paidOn: string; label: string },
): Promise<number> {
  if (!p.chargeId) return 0;
  const ch = await stripe.charges.retrieve(p.chargeId, { expand: ["balance_transaction"] }, { stripeAccount: p.account });
  const bt = ch.balance_transaction;
  // the balance transaction exists once the charge succeeds; if Stripe hasn't made it yet, try again later
  if (!bt || typeof bt === "string") throw new Error(`charge ${p.chargeId} has no balance transaction yet`);
  await tx.query(`update online_payments set stripe_charge_id = $2, fee_cents = $3 where stripe_payment_intent_id = $1`, [p.paymentIntentId, p.chargeId, bt.fee]);
  if (bt.fee <= 0) return 0;
  const clearing = await systemAccountId(tx, p.companyId, "stripe_clearing");
  const { feeAccountId } = await moneyAccounts(tx, p.companyId);
  const je = await createJournalEntry(inTx(tx), p.companyId, {
    txnDate: p.paidOn,
    memo: `Stripe’s fee on the card payment for ${p.label}. Recorded automatically.`,
    lines: [
      { accountId: feeAccountId, debitCents: bt.fee, description: `Stripe fee: ${p.label}` },
      { accountId: clearing, creditCents: bt.fee, description: `Stripe fee: ${p.label}` },
    ],
  });
  await tx.query(`update online_payments set fee_transaction_id = $2 where stripe_payment_intent_id = $1`, [p.paymentIntentId, je]);
  return bt.fee;
}

// ---------------------------------------------------------------------------
// taking a card payment back (refunds and disputes)
// ---------------------------------------------------------------------------

type OnlinePayment = { id: string; invoice_id: string; payment_transaction_id: string | null; refunded_cents: string; amount_cents: string; stripe_account_id: string | null };
type BookedPayment = { id: string; contact_id: string; balance_cents: string; voided_at: string | null };

async function onlinePayment(tx: Queryable, companyId: string, by: { paymentIntentId?: string | null; chargeId?: string | null }) {
  const r = await tx.query<OnlinePayment>(
    `select id, invoice_id, payment_transaction_id, refunded_cents::text, amount_cents::text, stripe_account_id from online_payments
      where company_id = $1 and (stripe_payment_intent_id = $2 or stripe_charge_id = $3) order by stripe_payment_intent_id = $2 desc limit 1 for update`,
    [companyId, by.paymentIntentId ?? null, by.chargeId ?? null],
  );
  return r.rows[0];
}

/** the payment in the books, if it's still there (not voided by hand) */
async function bookedPayment(tx: Queryable, op: OnlinePayment): Promise<BookedPayment | null> {
  if (!op.payment_transaction_id) return null;
  const pay = (await tx.query<BookedPayment>(
    `select id, contact_id, balance_cents::text, voided_at from transactions where id = $1 for update`, [op.payment_transaction_id],
  )).rows[0];
  return pay && !pay.voided_at ? pay : null;
}

async function invoiceInfo(tx: Queryable, invoiceId: string) {
  const r = (await tx.query<{ doc_number: string | null; timezone: string; voided: boolean; balance_cents: string }>(
    `select t.doc_number, c.timezone, t.voided_at is not null as voided, t.balance_cents::text from transactions t join companies c on c.id = t.company_id where t.id = $1`, [invoiceId],
  )).rows[0];
  return { label: `Invoice ${r?.doc_number ?? ""}`.trim(), timezone: r?.timezone ?? "UTC", voided: !!r?.voided, balance: Number(r?.balance_cents ?? 0) };
}

/**
 * Take `amount` of a card payment back: any credit the payment left on the customer is used up
 * first, then the invoice opens again. A Refund (A/R up, clearing down) records it, linked to the
 * payment so the payment can't be voided out from under it.
 */
async function takeBack(
  tx: Queryable, companyId: string, op: OnlinePayment, pay: BookedPayment, amount: number, date: string,
  note: (label: string, reopened: number) => string, details: Record<string, string>,
): Promise<string> {
  const { label } = await invoiceInfo(tx, op.invoice_id);
  const fromCredit = Math.min(amount, Number(pay.balance_cents));
  let reopen = amount - fromCredit;
  if (reopen > 0) {
    const link = (await tx.query<{ id: string; amount_cents: string }>(
      `select id, amount_cents::text from transaction_links where from_transaction_id = $1 and to_transaction_id = $2 and link_type = 'payment_application'`,
      [pay.id, op.invoice_id],
    )).rows[0];
    const take = Math.min(reopen, Number(link?.amount_cents ?? 0));
    if (link && take > 0) {
      if (take === Number(link.amount_cents)) await tx.query(`delete from transaction_links where id = $1`, [link.id]);
      else await tx.query(`update transaction_links set amount_cents = amount_cents - $2 where id = $1`, [link.id, take]);
      await refreshInvoiceBalance(tx, op.invoice_id);
    }
    reopen = take;
  }
  if (fromCredit > 0) await tx.query(`update transactions set balance_cents = balance_cents - $2 where id = $1`, [pay.id, fromCredit]);

  const ar = await systemAccountId(tx, companyId, "accounts_receivable");
  const clearing = await systemAccountId(tx, companyId, "stripe_clearing");
  const id = (await tx.query<{ id: string }>(
    `insert into transactions (company_id, txn_type, txn_date, contact_id, account_id, total_cents, balance_cents, status, private_note, details)
     values ($1,'refund_receipt',$2,$3,$4,$5,0,'closed',$6,$7) returning id`,
    [companyId, date, pay.contact_id, clearing, amount, note(label, reopen), JSON.stringify(details)],
  )).rows[0].id;
  const memo = `${details.stripe === "dispute" ? "Card dispute" : "Refund"}: ${label}`;
  await insertEntries(tx as never, companyId, id, date, [
    { accountId: ar, debitCents: amount, creditCents: 0, contactId: pay.contact_id, memo },
    { accountId: clearing, debitCents: 0, creditCents: amount, contactId: pay.contact_id, memo },
  ], new Map());
  await tx.query(
    `insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'refund_of',$4)`,
    [companyId, id, pay.id, amount],
  );
  return id;
}

// ---------------------------------------------------------------------------
// refund
// ---------------------------------------------------------------------------

/**
 * Money went back to the customer from Stripe. `refundedTotal` is Stripe's running total for the
 * charge, so a repeat or partial refund books only what's new. Returns a note for the webhook log.
 */
export async function recordRefund(
  tx: Queryable,
  p: { companyId: string; account: string; paymentIntentId: string; refundedTotal: number; when: Date },
): Promise<string> {
  const op = await onlinePayment(tx, p.companyId, { paymentIntentId: p.paymentIntentId });
  if (!op || (op.stripe_account_id && op.stripe_account_id !== p.account)) return "ignored: not one of our payments";
  const delta = p.refundedTotal - Number(op.refunded_cents);
  if (delta <= 0) return "refund already recorded";
  const markRefunded = () => tx.query(
    `update online_payments set refunded_cents = $2, status = case when $2 >= amount_cents then 'refunded' else status end where id = $1`,
    [op.id, p.refundedTotal],
  );
  const pay = await bookedPayment(tx, op);
  if (!pay) {
    // the payment isn't in the books (voided by hand): there's nothing to take the refund back from
    await markRefunded();
    return "refund noted: the payment isn't in the books";
  }
  const { timezone } = await invoiceInfo(tx, op.invoice_id);
  await takeBack(tx, p.companyId, op, pay, delta, companyToday({ timezone }, p.when),
    (label, reopen) => `Refunded in Stripe: ${fmt(delta)} of the card payment for ${label}.${reopen > 0 ? ` ${label} is open again for ${fmt(reopen)}; if the customer doesn’t owe it, give them a credit memo for it.` : ""} Recorded automatically.`,
    { stripe: "refund" });
  await markRefunded();
  return "refund recorded";
}

// ---------------------------------------------------------------------------
// dispute
// ---------------------------------------------------------------------------

export type DisputeBalanceTxn = { id: string; amount: number; fee: number; created: number };
export type Dispute = {
  id: string; amount: number; currency: string; status: string; reason?: string | null;
  payment_intent?: string | { id: string } | null; charge: string | { id: string };
  evidence_details?: { due_by?: number | null } | null;
  balance_transactions: DisputeBalanceTxn[];
};

/**
 * A customer disputed a card payment with their bank. Stripe takes the money (and its dispute fee)
 * out of the balance while the bank decides, and puts it back if the business wins. Each of those
 * movements is one of the dispute's balance transactions; every event books the ones not booked yet,
 * so events arriving twice or out of order are harmless.
 */
export async function recordDispute(tx: Queryable, p: { companyId: string; account: string; dispute: Dispute }): Promise<string> {
  const d = p.dispute;
  const pi = typeof d.payment_intent === "string" ? d.payment_intent : d.payment_intent?.id ?? null;
  const charge = typeof d.charge === "string" ? d.charge : d.charge.id;
  const op = await onlinePayment(tx, p.companyId, { paymentIntentId: pi, chargeId: charge });
  if (!op || (op.stripe_account_id && op.stripe_account_id !== p.account)) return "ignored: not one of our payments";
  const { timezone, label } = await invoiceInfo(tx, op.invoice_id);
  const respondBy = d.evidence_details?.due_by ? companyToday({ timezone }, new Date(d.evidence_details.due_by * 1000)) : null;

  await tx.query(
    `insert into stripe_disputes (company_id, stripe_dispute_id, online_payment_id, invoice_id, status, reason, amount_cents, respond_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (stripe_dispute_id) do update set status = excluded.status, reason = excluded.reason, amount_cents = excluded.amount_cents, respond_by = excluded.respond_by`,
    [p.companyId, d.id, op.id, op.invoice_id, d.status, d.reason ?? null, d.amount, respondBy],
  );
  const row = (await tx.query<{ id: string; taken_cents: string; returned_cents: string; booked_balance_transactions: string[] }>(
    `select id, taken_cents::text, returned_cents::text, booked_balance_transactions from stripe_disputes where stripe_dispute_id = $1 for update`, [d.id],
  )).rows[0];
  let taken = Number(row.taken_cents), returned = Number(row.returned_cents), fees = 0;
  const booked = new Set(row.booked_balance_transactions);
  const fresh = [...d.balance_transactions].filter((b) => !booked.has(b.id)).sort((a, b) => a.created - b.created);
  if (!fresh.length) return "dispute updated";

  const pay = await bookedPayment(tx, op);
  const clearing = await systemAccountId(tx, p.companyId, "stripe_clearing");
  for (const b of fresh) {
    const date = companyToday({ timezone }, new Date(b.created * 1000));
    if (b.amount < 0 && pay) {
      // taken out while the bank decides: the customer hasn't really paid that part
      const amount = -b.amount;
      await takeBack(tx, p.companyId, op, pay, amount, date,
        (lbl, reopen) => `Card dispute ${d.id}: the customer’s bank took back ${fmt(amount)} of the card payment for ${lbl} while it decides.${reopen > 0 ? ` ${lbl} is open again for ${fmt(reopen)}.` : ""} If you win, Stripe returns the money and it’s recorded as a payment. Respond in your Stripe dashboard. Recorded automatically.`,
        { stripe: "dispute", dispute_id: d.id });
      taken += amount;
      // the takeBack read the balance before; read it again for any later movement in this event
      Object.assign(pay, (await tx.query<{ balance_cents: string }>(`select balance_cents::text from transactions where id = $1`, [pay.id])).rows[0]);
    }
    if (b.amount > 0) {
      // the business won: the money comes back, as a payment on the invoice
      const amount = Math.min(b.amount, taken - returned);
      if (amount > 0) {
        const inv = await invoiceInfo(tx, op.invoice_id);
        const customer = pay?.contact_id ?? (await tx.query<{ contact_id: string }>(`select contact_id from transactions where id = $1`, [op.invoice_id])).rows[0].contact_id;
        const apply = inv.voided ? 0 : Math.min(amount, inv.balance);
        await createPayment(inTx(tx), p.companyId, {
          customerId: customer, txnDate: date, depositToAccountId: clearing, amountCents: amount, refNo: d.id.slice(0, 40),
          memo: `Returned by Stripe: the card dispute on ${label} was decided in your favour`,
          applications: apply > 0 ? [{ invoiceId: op.invoice_id, amountCents: apply }] : [],
        });
        returned += amount;
      }
    }
    if (b.fee !== 0) {
      const { feeAccountId } = await moneyAccounts(tx, p.companyId);
      const fee = Math.abs(b.fee);
      const back = b.fee < 0;
      await createJournalEntry(inTx(tx), p.companyId, {
        txnDate: date,
        memo: back ? `Stripe returned its dispute fee on ${label} (dispute ${d.id}). Recorded automatically.` : `Stripe’s fee for the card dispute on ${label} (dispute ${d.id}). Recorded automatically.`,
        lines: back
          ? [{ accountId: clearing, debitCents: fee, description: `Dispute fee returned: ${label}` }, { accountId: feeAccountId, creditCents: fee, description: `Dispute fee returned: ${label}` }]
          : [{ accountId: feeAccountId, debitCents: fee, description: `Dispute fee: ${label}` }, { accountId: clearing, creditCents: fee, description: `Dispute fee: ${label}` }],
      });
      fees += b.fee;
    }
    booked.add(b.id);
  }
  await tx.query(
    `update stripe_disputes set taken_cents = $2, returned_cents = $3, fee_cents = fee_cents + $4, booked_balance_transactions = $5 where id = $1`,
    [row.id, taken, returned, fees, [...booked]],
  );
  return "dispute recorded";
}

// ---------------------------------------------------------------------------
// payout
// ---------------------------------------------------------------------------

type Payout = { id: string; amount: number; currency: string; arrival_date: number };
type BalanceItem = Awaited<ReturnType<StripeApi["balanceTransactions"]["list"]>>["data"][number];

/** what a payout was made of: the part from invoices paid here, and how many other items */
async function payoutContents(tx: Queryable, stripe: StripeApi, companyId: string, account: string, payoutId: string) {
  const items: BalanceItem[] = [];
  let after: string | undefined;
  for (let page = 0; page < 50; page++) {
    const r = await stripe.balanceTransactions.list({ payout: payoutId, limit: 100, expand: ["data.source"], ...(after ? { starting_after: after } : {}) }, { stripeAccount: account });
    items.push(...r.data);
    if (!r.has_more || !r.data.length) break;
    after = r.data.at(-1)!.id;
  }
  const piOf = (s: BalanceItem["source"]) => {
    if (!s || typeof s === "string") return null;
    const pi = s.payment_intent;
    return typeof pi === "string" ? pi : pi?.id ?? null;
  };
  const idOf = (s: BalanceItem["source"]) => (!s ? null : typeof s === "string" ? s : s.id);
  const pis = [...new Set(items.map((i) => piOf(i.source)).filter((x): x is string => !!x))];
  const ours = new Set((await tx.query<{ stripe_payment_intent_id: string }>(
    `select stripe_payment_intent_id from online_payments where company_id = $1 and stripe_account_id = $2 and stripe_payment_intent_id = any($3::text[]) and payment_transaction_id is not null`,
    [companyId, account, pis],
  )).rows.map((r) => r.stripe_payment_intent_id));
  // an earlier payout the bank sent back returns to the balance as one line: its part from here comes with it
  const failedIds = items.filter((i) => i.type === "payout_failure").map((i) => idOf(i.source)).filter((x): x is string => !!x);
  const failed = new Map((await tx.query<{ stripe_payout_id: string; ours_cents: string }>(
    `select stripe_payout_id, ours_cents::text from stripe_payouts where company_id = $1 and status = 'failed' and stripe_payout_id = any($2::text[])`, [companyId, failedIds],
  )).rows.map((r) => [r.stripe_payout_id, Number(r.ours_cents)]));

  let oursCents = 0, others = 0;
  for (const i of items) {
    if (i.type === "payout") continue; // the payout's own line
    const pi = piOf(i.source);
    if (pi && ours.has(pi)) { oursCents += i.net; continue; }
    if (i.type === "payout_failure") {
      const back = failed.get(idOf(i.source) ?? "") ?? 0;
      oursCents += back;
      if (back !== i.net) others++;
      continue;
    }
    others++;
  }
  return { oursCents, others, ours };
}

/**
 * Stripe paid out to the business's bank. We ask Stripe what the payout was made of, and move the
 * part that came from invoices paid here (payments net of fees, less refunds and disputes) from
 * clearing to the bank account. Anything else in it (the business's other Stripe sales) is left for
 * them to file.
 */
export async function recordPayout(tx: Queryable, stripe: StripeApi, p: { companyId: string; account: string; payout: Payout }): Promise<string> {
  const seen = (await tx.query(`select 1 from stripe_payouts where stripe_payout_id = $1`, [p.payout.id])).rows[0];
  if (seen) return "payout already recorded";
  const co = (await tx.query<{ timezone: string; home_currency: string }>(`select timezone, home_currency from companies where id = $1`, [p.companyId])).rows[0];
  if (p.payout.currency.toUpperCase() !== co.home_currency.toUpperCase()) return `ignored: payout in ${p.payout.currency}`;

  const { oursCents, others, ours } = await payoutContents(tx, stripe, p.companyId, p.account, p.payout.id);
  const arrival = companyToday({ timezone: co.timezone }, new Date(p.payout.arrival_date * 1000));
  let transferId: string | null = null;
  if (oursCents > 0) {
    const clearing = await systemAccountId(tx, p.companyId, "stripe_clearing");
    const { payoutAccountId } = await moneyAccounts(tx, p.companyId);
    transferId = await createTransfer(inTx(tx), p.companyId, {
      fromAccountId: clearing, toAccountId: payoutAccountId, amountCents: oursCents, txnDate: arrival,
      memo: `Stripe payout ${p.payout.id} of ${fmt(p.payout.amount)}.${others ? ` ${fmt(oursCents)} of it came from invoices paid here; the rest is other Stripe activity (${others} ${others === 1 ? "item" : "items"}), so file the remainder of the bank deposit yourself.` : ""} Recorded automatically.`,
    });
  }
  await tx.query(
    `insert into stripe_payouts (company_id, stripe_payout_id, amount_cents, ours_cents, other_count, arrival_date, transfer_transaction_id) values ($1,$2,$3,$4,$5,$6,$7)`,
    [p.companyId, p.payout.id, p.payout.amount, oursCents, others, arrival, transferId],
  );
  if (ours.size) {
    await tx.query(`update online_payments set stripe_payout_id = $3 where company_id = $1 and stripe_payment_intent_id = any($2::text[])`, [p.companyId, [...ours], p.payout.id]);
  }
  return transferId ? "payout recorded" : "payout noted: nothing in it from invoices paid here";
}

/**
 * The bank sent a payout back (a closed account, wrong details). The money is in the Stripe balance
 * again, so what the payout's transfer moved goes back to clearing, and Stripe pays it out again
 * later: that payout counts it, through its "payout failure" line.
 */
export async function recordPayoutFailure(
  tx: Queryable, stripe: StripeApi,
  p: { companyId: string; account: string; payout: Payout & { failure_message?: string | null }; when: Date },
): Promise<string> {
  const co = (await tx.query<{ timezone: string; home_currency: string }>(`select timezone, home_currency from companies where id = $1`, [p.companyId])).rows[0];
  if (p.payout.currency.toUpperCase() !== co.home_currency.toUpperCase()) return `ignored: payout in ${p.payout.currency}`;
  const row = (await tx.query<{ id: string; status: string; ours_cents: string; transfer_transaction_id: string | null }>(
    `select id, status, ours_cents::text, transfer_transaction_id from stripe_payouts where stripe_payout_id = $1 for update`, [p.payout.id],
  )).rows[0];
  if (row?.status === "failed") return "failed payout already recorded";
  const reason = p.payout.failure_message?.trim() || "the bank didn’t accept it";
  if (!row) {
    // failed before it was ever paid: nothing moved, but note what it held so the next payout can count it
    const { oursCents, others } = await payoutContents(tx, stripe, p.companyId, p.account, p.payout.id);
    const arrival = companyToday({ timezone: co.timezone }, new Date(p.payout.arrival_date * 1000));
    await tx.query(
      `insert into stripe_payouts (company_id, stripe_payout_id, amount_cents, ours_cents, other_count, arrival_date, status, failure_message)
       values ($1,$2,$3,$4,$5,$6,'failed',$7)`,
      [p.companyId, p.payout.id, p.payout.amount, oursCents, others, arrival, reason],
    );
    return "failed payout noted: nothing had been recorded for it";
  }
  let reversal: string | null = null;
  if (row.transfer_transaction_id && Number(row.ours_cents) > 0) {
    const bank = (await tx.query<{ account_id: string }>(
      `select account_id from ledger_entries where transaction_id = $1 and debit_cents > 0 limit 1`, [row.transfer_transaction_id],
    )).rows[0]?.account_id;
    const voided = (await tx.query<{ v: boolean }>(`select voided_at is not null as v from transactions where id = $1`, [row.transfer_transaction_id])).rows[0]?.v;
    if (bank && !voided) {
      const clearing = await systemAccountId(tx, p.companyId, "stripe_clearing");
      reversal = await createTransfer(inTx(tx), p.companyId, {
        fromAccountId: bank, toAccountId: clearing, amountCents: Number(row.ours_cents), txnDate: companyToday({ timezone: co.timezone }, p.when),
        memo: `Stripe payout ${p.payout.id} was sent back by the bank (${reason}), so its ${fmt(Number(row.ours_cents))} is back in Stripe. Stripe pays it out again once your bank details are fixed in your Stripe dashboard. Recorded automatically.`,
      });
    }
  }
  await tx.query(`update stripe_payouts set status = 'failed', failure_message = $2, reversal_transaction_id = $3 where id = $1`, [row.id, reason, reversal]);
  await tx.query(`update online_payments set stripe_payout_id = null where company_id = $1 and stripe_payout_id = $2`, [p.companyId, p.payout.id]);
  return reversal ? "failed payout recorded" : "failed payout noted";
}
