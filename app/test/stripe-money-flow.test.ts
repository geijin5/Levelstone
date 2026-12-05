import { beforeAll, describe, expect, it } from "vitest";
import Stripe from "stripe";
import type { BaseDb, Db } from "@/lib/db/core";
import { processStripeWebhook } from "@/lib/payments/stripe-webhook";
import { setMoneyAccounts } from "@/lib/payments/money-flow";
import type { StripeApi } from "@/lib/payments/connect";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem, listAccounts } from "@/lib/services/lists";
import { createInvoice, getTransaction } from "@/lib/services/transactions";
import { voidTransaction } from "@/lib/services/accounting";
import { asUser, freshDb, makeUser } from "./helpers";

const SECRET = "whsec_test_only_money_flow";
const ACCOUNT = "acct_money_flow";
let base: BaseDb, me: Db, co: string, cust: string, item: string;
const today = "2026-12-05";

type Bt = Awaited<ReturnType<StripeApi["balanceTransactions"]["list"]>>["data"][number];
/** a Stripe that knows each charge's fee and each payout's contents */
function fakeStripe(fees: Record<string, number>, payouts: Record<string, Bt[]>) {
  const calls = { charges: [] as { id: string; account: unknown }[], lists: [] as unknown[] };
  const api = {
    calls,
    accounts: { async create() { throw new Error("no"); }, async retrieve() { throw new Error("no"); } },
    accountLinks: { async create() { throw new Error("no"); } },
    checkout: { sessions: { async create() { throw new Error("no"); } } },
    charges: {
      async retrieve(id: string, _p: unknown, opts: { stripeAccount?: string }) {
        calls.charges.push({ id, account: opts.stripeAccount });
        return { id, balance_transaction: { fee: fees[id] ?? 0, net: 0 } };
      },
    },
    balanceTransactions: {
      async list(params: { payout?: string; starting_after?: string }, opts: { stripeAccount?: string }) {
        calls.lists.push({ ...params, account: opts.stripeAccount });
        const all = payouts[params.payout!] ?? [];
        // two per page, so paging is exercised
        const start = params.starting_after ? all.findIndex((b) => b.id === params.starting_after) + 1 : 0;
        return { data: all.slice(start, start + 2), has_more: start + 2 < all.length };
      },
    },
  };
  return api as unknown as StripeApi & { calls: typeof calls };
}

let n = 0;
function signed(type: string, object: Record<string, unknown>, account = ACCOUNT) {
  const payload = JSON.stringify({
    id: `evt_flow_${++n}`, object: "event", type, account, api_version: "2025-01-01", created: 1764950000, livemode: false, pending_webhooks: 1, request: null,
    data: { object },
  });
  return { payload, sig: Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET }) };
}
const send = (e: { payload: string; sig: string }, stripe: StripeApi) => processStripeWebhook(base, e.payload, e.sig, SECRET, 300, () => stripe);
const paid = (pi: string, invoice: string, amount: number, charge: string) =>
  signed("payment_intent.succeeded", { id: pi, object: "payment_intent", amount, amount_received: amount, currency: "usd", created: 1764950000, latest_charge: charge, metadata: { company_id: co, invoice_id: invoice } });
const balance = async (name: string) => (await listAccounts(me, co)).find((a) => a.name === name)!.balance_cents;
const clearing = async () => (await listAccounts(me, co)).find((a) => a.system_role === "stripe_clearing")!.balance_cents;
const invoiceFor = (cents: number) => createInvoice(me, co, { customerId: cust, txnDate: "2026-11-20", dueDate: "2026-12-20", lines: [{ itemId: item, qty: "1", rateCents: String(cents) }] });

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Flow Books", timezone: "America/New_York" });
  cust = await createContact(me, co, { kind: "customer", displayName: "Card Customer" });
  const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  item = await createItem(me, co, { name: "Work", type: "service", incomeAccountId: income });
  await base.query(`insert into payment_accounts (company_id, stripe_account_id, charges_enabled, payouts_enabled) values ($1, $2, true, true)`, [co, ACCOUNT]);
});

describe("Stripe's fees, refunds and payouts in the books", () => {
  let inv1: string;
  const stripe = fakeStripe({ ch_1: 755, ch_2: 0 }, {
    po_1: [
      { id: "txn_a", type: "charge", net: 24245, source: { id: "ch_1", object: "charge", payment_intent: "pi_flow_1" } },
      { id: "txn_b", type: "refund", net: -5000, source: { id: "re_1", object: "refund", payment_intent: "pi_flow_1" } },
      { id: "txn_c", type: "charge", net: 1000, source: { id: "ch_shop", object: "charge", payment_intent: "pi_their_shop" } }, // their other Stripe sales
      { id: "txn_d", type: "payout", net: -20245, source: "po_1" },
    ],
  });

  it("books Stripe's fee from the charge, on the business's own account, so clearing holds what Stripe will pay out", async () => {
    inv1 = await invoiceFor(25000);
    expect(await send(paid("pi_flow_1", inv1, 25000, "ch_1"), stripe)).toEqual({ status: 200, body: "payment and fee recorded" });
    expect(stripe.calls.charges).toEqual([{ id: "ch_1", account: ACCOUNT }]);
    expect(await clearing()).toBe(24245);
    expect(await balance("Bank and card fees")).toBe(755);
    const op = (await base.query<{ fee_cents: string; stripe_charge_id: string; fee_transaction_id: string }>(`select fee_cents, stripe_charge_id, fee_transaction_id from online_payments where stripe_payment_intent_id = 'pi_flow_1'`)).rows[0];
    expect(Number(op.fee_cents)).toBe(755);
    expect(op.stripe_charge_id).toBe("ch_1");
    expect((await getTransaction(me, co, op.fee_transaction_id, today))?.txn_type).toBe("journal_entry");
    // the trial balance still balances
    const off = (await me.query<{ d: string }>(`select coalesce(sum(debit_cents - credit_cents),0)::text d from ledger_entries where company_id = $1`, [co])).rows[0].d;
    expect(Number(off)).toBe(0);
  });

  it("a refund goes back out of clearing, opens the invoice again by that much, and is booked once", async () => {
    const refund = (total: number) => signed("charge.refunded", { id: "ch_1", object: "charge", payment_intent: "pi_flow_1", amount: 25000, amount_refunded: total });
    expect((await send(refund(5000), stripe)).body).toBe("refund recorded");
    expect((await send(refund(5000), stripe)).body).toBe("refund already recorded"); // the same refund again
    expect(await clearing()).toBe(19245);
    const inv = await getTransaction(me, co, inv1, today);
    expect(inv?.balance_cents).toBe(5000);
    const r = (await me.query<{ id: string; total_cents: string; private_note: string }>(`select id, total_cents::text, private_note from transactions where company_id = $1 and txn_type = 'refund_receipt'`, [co])).rows;
    expect(r).toHaveLength(1);
    expect(Number(r[0].total_cents)).toBe(5000);
    expect(r[0].private_note).toMatch(/open again for \$50\.00/);
    // the customer owes it again, in A/R as well as on the invoice
    const ar = (await me.query<{ d: string }>(`select sum(l.debit_cents - l.credit_cents)::text d from ledger_entries l join accounts a on a.id = l.account_id where l.company_id = $1 and a.system_role = 'accounts_receivable' and l.contact_id = $2`, [co, cust])).rows[0].d;
    expect(Number(ar)).toBe(5000);
    // the payment can't be voided out from under its refund
    const pay = (await base.query<{ payment_transaction_id: string }>(`select payment_transaction_id from online_payments where stripe_payment_intent_id = 'pi_flow_1'`)).rows[0].payment_transaction_id;
    await expect(voidTransaction(me, co, pay)).rejects.toThrow(/refunded through Stripe/);
    await expect(voidTransaction(me, co, r[0].id)).rejects.toThrow(/can't be voided/);
  });

  it("a payout moves only what came from invoices paid here to the bank, and says what's left", async () => {
    const payout = signed("payout.paid", { id: "po_1", object: "payout", amount: 20245, currency: "usd", arrival_date: 1765000000, status: "paid" });
    expect((await send(payout, stripe)).body).toBe("payout recorded");
    expect(stripe.calls.lists.length).toBe(2); // two pages
    expect(await clearing()).toBe(0);
    expect(await balance("Checking")).toBe(19245);
    const t = (await me.query<{ private_note: string; txn_type: string }>(
      `select t.private_note, t.txn_type from stripe_payouts p join transactions t on t.id = p.transfer_transaction_id where p.stripe_payout_id = 'po_1'`,
    )).rows[0];
    expect(t.txn_type).toBe("transfer");
    expect(t.private_note).toMatch(/other Stripe activity \(1 item\)/);
    const again = signed("payout.paid", { id: "po_1", object: "payout", amount: 20245, currency: "usd", arrival_date: 1765000000, status: "paid" });
    expect((await send(again, stripe)).body).toBe("payout already recorded");
    expect(await balance("Checking")).toBe(19245);
  });

  it("uses the bank and fee accounts the admin chose", async () => {
    const savings = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Savings'`, [co])).rows[0].id;
    const advertising = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Advertising and marketing'`, [co])).rows[0].id;
    await expect(setMoneyAccounts(base, co, { payoutAccountId: advertising, feeAccountId: advertising })).rejects.toThrow(/bank account/);
    await setMoneyAccounts(base, co, { payoutAccountId: savings, feeAccountId: advertising });
    const inv2 = await invoiceFor(10000);
    const s2 = fakeStripe({ ch_3: 320 }, { po_2: [{ id: "txn_e", type: "charge", net: 9680, source: { id: "ch_3", object: "charge", payment_intent: "pi_flow_3" } }] });
    await send(paid("pi_flow_3", inv2, 10000, "ch_3"), s2);
    expect(await balance("Advertising and marketing")).toBe(320);
    expect((await send(signed("payout.paid", { id: "po_2", object: "payout", amount: 9680, currency: "usd", arrival_date: 1765100000 }), s2)).body).toBe("payout recorded");
    expect(await balance("Savings")).toBe(9680);
  });

  it("a refund within what the customer overpaid uses up that credit and leaves the invoice paid", async () => {
    const inv3 = await invoiceFor(4000);
    await send(paid("pi_flow_4", inv3, 5000, "ch_2"), stripe); // 10.00 more than owed: a credit on the customer
    const pay = (await base.query<{ payment_transaction_id: string }>(`select payment_transaction_id from online_payments where stripe_payment_intent_id = 'pi_flow_4'`)).rows[0].payment_transaction_id;
    expect((await getTransaction(me, co, pay, today))?.balance_cents).toBe(1000);
    await send(signed("charge.refunded", { id: "ch_2", object: "charge", payment_intent: "pi_flow_4", amount: 5000, amount_refunded: 1000 }), stripe);
    expect((await getTransaction(me, co, pay, today))?.balance_cents).toBe(0);
    expect((await getTransaction(me, co, inv3, today))?.balance_cents).toBe(0);
    // refund the rest: the invoice is owed in full again, and the payment shows as refunded
    await send(signed("charge.refunded", { id: "ch_2", object: "charge", payment_intent: "pi_flow_4", amount: 5000, amount_refunded: 5000 }), stripe);
    expect((await getTransaction(me, co, inv3, today))?.balance_cents).toBe(4000);
    expect((await base.query<{ status: string }>(`select status from online_payments where stripe_payment_intent_id = 'pi_flow_4'`)).rows[0].status).toBe("refunded");
  });

  it("ignores refunds and payouts from accounts that aren't ours", async () => {
    expect((await send(signed("charge.refunded", { id: "ch_1", object: "charge", payment_intent: "pi_flow_1", amount_refunded: 25000 }, "acct_stranger"), stripe)).body).toMatch(/ignored/);
    expect((await send(signed("payout.paid", { id: "po_x", object: "payout", amount: 1, currency: "usd", arrival_date: 1765000000 }, "acct_stranger"), stripe)).body).toMatch(/ignored/);
    expect(Number((await base.query<{ refunded_cents: string }>(`select refunded_cents from online_payments where stripe_payment_intent_id = 'pi_flow_1'`)).rows[0].refunded_cents)).toBe(5000);
  });
});
