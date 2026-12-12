/**
 * For e2e/online-money.spec.ts: before its own server starts, give the seeded books (at PGLITE_DIR)
 *  - a Stripe account that can take payments, so invoices get a Pay button;
 *  - a known link token on one open invoice (OM_TOKEN);
 *  - a Square connection that needs signing in again, feeding Checking;
 *  - a card payment on another invoice with part of it refunded, then disputed (needs a response);
 *  - one Stripe payout, and one the bank sent back.
 * No call goes to Stripe or Square. Run with tsx.
 */
import { createHash } from "node:crypto";
import { openDb } from "../../src/lib/db/core";
import { encryptField } from "../../src/lib/crypto/secrets";
import { createPayment } from "../../src/lib/services/transactions";
import { systemAccountId } from "../../src/lib/services/company";
import { recordDispute, recordRefund } from "../../src/lib/payments/money-flow";

async function main() {
  const db = await openDb(process.env.PGLITE_DIR);
  const co = (await db.query<{ id: string }>(`select id from companies order by created_at limit 1`)).rows[0].id;
  await db.query(`insert into payment_accounts (company_id, stripe_account_id, charges_enabled, payouts_enabled, details_submitted) values ($1, 'acct_e2e_only', true, true, true)`, [co]);
  const inv = (await db.query<{ id: string }>(
    `select id from transactions where company_id = $1 and txn_type = 'invoice' and voided_at is null and balance_cents > 100 and status <> 'draft' order by txn_date desc limit 1`, [co],
  )).rows[0].id;
  await db.query(`update transactions set public_token_hash = $2 where id = $1`, [inv, createHash("sha256").update(process.env.OM_TOKEN!).digest("hex")]);
  const conn = (await db.query<{ id: string }>(
    `insert into bank_connections (company_id, provider, institution_name, external_item_id, status, error_code) values ($1, 'square', 'Square: Riverside', 'merchant-e2e', 'needs_reauth', 'UNAUTHORIZED') returning id`, [co],
  )).rows[0].id;
  await db.query(`insert into bank_connection_secrets (connection_id, access_token_enc) values ($1, $2)`, [conn, encryptField(JSON.stringify({ access: "e2e-placeholder", refresh: null, expiresAt: null }))]);
  const checking = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
  await db.query(
    `insert into bank_accounts (company_id, account_id, name, connection_id, external_account_id, mask) values ($1,$2,'Checking',$3,'merchant-e2e',null)
     on conflict (account_id) do update set connection_id = excluded.connection_id, external_account_id = excluded.external_account_id, mask = excluded.mask`,
    [co, checking, conn],
  );
  // a card payment on another open invoice, then a partial refund of it, booked the way the webhook does
  const other = (await db.query<{ id: string; contact_id: string; balance_cents: string }>(
    `select id, contact_id, balance_cents::text from transactions where company_id = $1 and txn_type = 'invoice' and voided_at is null and balance_cents > 3000 and status <> 'draft' and id <> $2 order by txn_date desc limit 1`, [co, inv],
  )).rows[0];
  const clearing = await systemAccountId(db, co, "stripe_clearing");
  const pay = await createPayment(db, co, {
    customerId: other.contact_id, txnDate: "2026-12-01", depositToAccountId: clearing, amountCents: Number(other.balance_cents),
    refNo: "pi_e2e_paid", memo: "Paid online by card or bank transfer", applications: [{ invoiceId: other.id, amountCents: Number(other.balance_cents) }],
  });
  await db.query(
    `insert into online_payments (company_id, invoice_id, stripe_payment_intent_id, amount_cents, status, payment_transaction_id, stripe_account_id) values ($1,$2,'pi_e2e_paid',$3,'succeeded',$4,'acct_e2e_only')`,
    [co, other.id, Number(other.balance_cents), pay],
  );
  await db.transaction((tx) => recordRefund(tx, { companyId: co, account: "acct_e2e_only", paymentIntentId: "pi_e2e_paid", refundedTotal: 2500, when: new Date("2026-12-03T15:00:00Z") }));
  const refund = (await db.query<{ id: string }>(`select id from transactions where company_id = $1 and txn_type = 'refund_receipt'`, [co])).rows[0].id;
  await db.query(`update online_payments set stripe_charge_id = 'ch_e2e_paid' where stripe_payment_intent_id = 'pi_e2e_paid'`);
  await db.transaction((tx) => recordDispute(tx, { companyId: co, account: "acct_e2e_only", dispute: {
    id: "dp_e2e_1", amount: 1000, currency: "usd", status: "needs_response", reason: "fraudulent", charge: "ch_e2e_paid", payment_intent: "pi_e2e_paid",
    evidence_details: { due_by: Date.parse("2026-12-20T12:00:00Z") / 1000 },
    balance_transactions: [{ id: "txn_e2e_dw", amount: -1000, fee: 1500, created: Date.parse("2026-12-04T15:00:00Z") / 1000 }],
  } }));
  const dispute = (await db.query<{ id: string }>(`select id from transactions where company_id = $1 and txn_type = 'refund_receipt' and details->>'stripe' = 'dispute'`, [co])).rows[0].id;
  // a third invoice paid by card, disputed for 40.00 and lost: owed again, ready to write off
  const third = (await db.query<{ id: string; contact_id: string; balance_cents: string }>(
    `select id, contact_id, balance_cents::text from transactions where company_id = $1 and txn_type = 'invoice' and voided_at is null and balance_cents > 4000 and status <> 'draft' and id <> all($2::uuid[]) order by txn_date desc limit 1`, [co, [inv, other.id]],
  )).rows[0];
  const pay3 = await createPayment(db, co, {
    customerId: third.contact_id, txnDate: "2026-12-01", depositToAccountId: clearing, amountCents: Number(third.balance_cents),
    refNo: "pi_e2e_lost", memo: "Paid online by card or bank transfer", applications: [{ invoiceId: third.id, amountCents: Number(third.balance_cents) }],
  });
  await db.query(
    `insert into online_payments (company_id, invoice_id, stripe_payment_intent_id, stripe_charge_id, amount_cents, status, payment_transaction_id, stripe_account_id) values ($1,$2,'pi_e2e_lost','ch_e2e_lost',$3,'succeeded',$4,'acct_e2e_only')`,
    [co, third.id, Number(third.balance_cents), pay3],
  );
  await db.transaction((tx) => recordDispute(tx, { companyId: co, account: "acct_e2e_only", dispute: {
    id: "dp_e2e_lost", amount: 4000, currency: "usd", status: "lost", reason: "product_not_received", charge: "ch_e2e_lost", payment_intent: "pi_e2e_lost",
    balance_transactions: [{ id: "txn_e2e_lost", amount: -4000, fee: 1500, created: Date.parse("2026-11-28T15:00:00Z") / 1000 }],
  } }));
  // the spec opens these directly
  (await import("node:fs")).writeFileSync(process.env.OM_OUT!, JSON.stringify({ payment: pay, refund, dispute, invoice: other.id, lostInvoice: third.id, lostBalance: Number(third.balance_cents) }));
  await db.query(
    `insert into stripe_payouts (company_id, stripe_payout_id, amount_cents, ours_cents, other_count, arrival_date) values ($1, 'po_e2e_1', 51234, 50234, 1, '2026-12-04')`, [co],
  );
  await db.query(
    `insert into stripe_payouts (company_id, stripe_payout_id, amount_cents, ours_cents, other_count, arrival_date, status, failure_message) values ($1, 'po_e2e_0', 9900, 9900, 0, '2026-12-02', 'failed', 'The bank account has been closed.')`, [co],
  );
  await (db as unknown as { close?: () => Promise<void> }).close?.();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
