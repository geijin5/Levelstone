import { beforeAll, describe, expect, it } from "vitest";
import Stripe from "stripe";
import type { BaseDb, Db } from "@/lib/db/core";
import { processStripeWebhook } from "@/lib/payments/stripe-webhook";
import type { StripeApi } from "@/lib/payments/connect";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem, listAccounts } from "@/lib/services/lists";
import { createInvoice, getTransaction } from "@/lib/services/transactions";
import { voidTransaction } from "@/lib/services/accounting";
import { updateCreditMemo } from "@/lib/services/sales";
import { disputesToWriteOff, writeOffDispute } from "@/lib/payments/dispute-write-off";
import { asUser, freshDb, makeUser } from "./helpers";

const SECRET = "whsec_test_only_disputes";
const ACCOUNT = "acct_disputes";
let base: BaseDb, me: Db, co: string, cust: string, item: string;
const today = "2026-12-05";

type Bt = Awaited<ReturnType<StripeApi["balanceTransactions"]["list"]>>["data"][number];
const fees: Record<string, number> = { ch_d1: 600, ch_d2: 300, ch_d3: 0 };
const payouts: Record<string, Bt[]> = {
  po_ok: [{ id: "bt_1", type: "charge", net: 19400, source: { id: "ch_d1", object: "charge", payment_intent: "pi_d1" } }],
  po_again: [{ id: "bt_2", type: "payout_failure", net: 19400, source: { id: "po_ok", object: "payout" } }],
  po_never: [{ id: "bt_3", type: "charge", net: 5000, source: { id: "ch_d3", object: "charge", payment_intent: "pi_d3" } }],
  po_later: [
    { id: "bt_4", type: "payout_failure", net: 5000, source: "po_never" },
    { id: "bt_5", type: "charge", net: 700, source: { id: "ch_shop", object: "charge", payment_intent: "pi_their_shop" } },
  ],
};
const stripe = {
  accounts: { async create() { throw new Error("no"); }, async retrieve() { throw new Error("no"); } },
  accountLinks: { async create() { throw new Error("no"); } },
  checkout: { sessions: { async create() { throw new Error("no"); } } },
  charges: { async retrieve(id: string) { return { id, balance_transaction: { fee: fees[id] ?? 0, net: 0 } }; } },
  balanceTransactions: { async list(p: { payout?: string }) { return { data: payouts[p.payout!] ?? [], has_more: false }; } },
} as unknown as StripeApi;

let n = 0;
function send(type: string, object: Record<string, unknown>, account = ACCOUNT) {
  const payload = JSON.stringify({
    id: `evt_disp_${++n}`, object: "event", type, account, api_version: "2025-01-01", created: 1765200000, livemode: false, pending_webhooks: 1, request: null,
    data: { object },
  });
  return processStripeWebhook(base, payload, Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET }), SECRET, 300, () => stripe);
}
const pay = (pi: string, invoice: string, amount: number, charge: string) =>
  send("payment_intent.succeeded", { id: pi, object: "payment_intent", amount, amount_received: amount, currency: "usd", created: 1765000000, latest_charge: charge, metadata: { company_id: co, invoice_id: invoice } });
const dispute = (id: string, charge: string, pi: string, amount: number, status: string, bts: { id: string; amount: number; fee: number; created: number }[]) =>
  ({ id, object: "dispute", amount, currency: "usd", status, reason: "fraudulent", charge, payment_intent: pi, evidence_details: { due_by: 1766000000 }, balance_transactions: bts });
const acct = async (pred: (a: { name: string; system_role: string | null }) => boolean) => (await listAccounts(me, co)).find(pred)!.balance_cents;
const clearing = () => acct((a) => a.system_role === "stripe_clearing");
const checking = () => acct((a) => a.name === "Checking");
const feesAcct = () => acct((a) => a.name === "Bank and card fees");
const balanced = async () => Number((await me.query<{ d: string }>(`select coalesce(sum(debit_cents - credit_cents),0)::text d from ledger_entries where company_id = $1`, [co])).rows[0].d);
const invoiceFor = (cents: number) => createInvoice(me, co, { customerId: cust, txnDate: "2026-11-20", dueDate: "2026-12-20", lines: [{ itemId: item, qty: "1", rateCents: String(cents) }] });

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Dispute Books", timezone: "America/New_York" });
  cust = await createContact(me, co, { kind: "customer", displayName: "Disputing Customer" });
  const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  item = await createItem(me, co, { name: "Work", type: "service", incomeAccountId: income });
  await base.query(`insert into payment_accounts (company_id, stripe_account_id, charges_enabled, payouts_enabled) values ($1, $2, true, true)`, [co, ACCOUNT]);
});

describe("card disputes", () => {
  let inv: string;
  const withdrawn = { id: "txn_dw", amount: -20000, fee: 1500, created: 1765100000 };
  const reinstated = { id: "txn_dr", amount: 20000, fee: -1500, created: 1765900000 };

  it("money taken by a dispute comes out of clearing, the invoice opens again, the fee is an expense, once", async () => {
    inv = await invoiceFor(20000);
    await pay("pi_d1", inv, 20000, "ch_d1");
    expect(await clearing()).toBe(19400);
    expect((await send("charge.dispute.created", dispute("dp_1", "ch_d1", "pi_d1", 20000, "needs_response", [withdrawn]))).body).toBe("dispute recorded");
    expect((await send("charge.dispute.funds_withdrawn", dispute("dp_1", "ch_d1", "pi_d1", 20000, "needs_response", [withdrawn]))).body).toBe("dispute updated");
    expect(await clearing()).toBe(19400 - 20000 - 1500);
    expect(await feesAcct()).toBe(600 + 1500);
    expect((await getTransaction(me, co, inv, today))?.balance_cents).toBe(20000);
    const back = (await me.query<{ id: string; details: { stripe: string; dispute_id: string }; private_note: string }>(
      `select id, details, private_note from transactions where company_id = $1 and txn_type = 'refund_receipt'`, [co],
    )).rows;
    expect(back).toHaveLength(1);
    expect(back[0].details).toMatchObject({ stripe: "dispute", dispute_id: "dp_1" });
    expect(back[0].private_note).toMatch(/Card dispute dp_1/);
    const row = (await base.query<{ status: string; taken_cents: string; respond_by: string }>(`select status, taken_cents::text, respond_by::text from stripe_disputes where stripe_dispute_id = 'dp_1'`)).rows[0];
    expect(row).toMatchObject({ status: "needs_response", taken_cents: "20000", respond_by: "2025-12-17" });
    const p = (await base.query<{ payment_transaction_id: string }>(`select payment_transaction_id from online_payments where stripe_payment_intent_id = 'pi_d1'`)).rows[0].payment_transaction_id;
    await expect(voidTransaction(me, co, p)).rejects.toThrow(/refunded through Stripe/);
    expect(await balanced()).toBe(0);
  });

  it("a won dispute brings the money back as a payment on the invoice, and the returned fee", async () => {
    expect((await send("charge.dispute.funds_reinstated", dispute("dp_1", "ch_d1", "pi_d1", 20000, "under_review", [withdrawn, reinstated]))).body).toBe("dispute recorded");
    expect((await send("charge.dispute.closed", dispute("dp_1", "ch_d1", "pi_d1", 20000, "won", [withdrawn, reinstated]))).body).toBe("dispute updated");
    expect(await clearing()).toBe(19400);
    expect(await feesAcct()).toBe(600);
    expect((await getTransaction(me, co, inv, today))?.balance_cents).toBe(0);
    expect((await base.query<{ status: string; returned_cents: string; fee_cents: string }>(`select status, returned_cents::text, fee_cents::text from stripe_disputes where stripe_dispute_id = 'dp_1'`)).rows[0])
      .toEqual({ status: "won", returned_cents: "20000", fee_cents: "0" });
    expect(await balanced()).toBe(0);
  });

  it("a lost dispute leaves the invoice open, found by the charge when there's no payment intent", async () => {
    const inv2 = await invoiceFor(8000);
    await pay("pi_d2", inv2, 8000, "ch_d2");
    const d = { ...dispute("dp_2", "ch_d2", "pi_d2", 8000, "needs_response", [{ id: "txn_dw2", amount: -8000, fee: 1500, created: 1765100000 }]), payment_intent: null };
    await send("charge.dispute.created", d);
    await send("charge.dispute.closed", { ...d, status: "lost" });
    expect((await getTransaction(me, co, inv2, today))?.balance_cents).toBe(8000);
    expect((await base.query<{ status: string }>(`select status from stripe_disputes where stripe_dispute_id = 'dp_2'`)).rows[0].status).toBe("lost");
  });

  it("ignores disputes on other accounts and on payments that aren't ours", async () => {
    expect((await send("charge.dispute.created", dispute("dp_x", "ch_d1", "pi_d1", 1, "needs_response", []), "acct_stranger")).body).toMatch(/ignored/);
    expect((await send("charge.dispute.created", dispute("dp_y", "ch_shop", "pi_their_shop", 1, "needs_response", []))).body).toMatch(/ignored/);
  });
});

describe("failed payouts", () => {
  it("a payout the bank sends back is moved back to clearing, once, and counted when Stripe pays it again", async () => {
    // start from a clean clearing: settle dp_2's taken amount out of the way by measuring deltas
    const c0 = await clearing(), k0 = await checking();
    await send("payout.paid", { id: "po_ok", object: "payout", amount: 19400, currency: "usd", arrival_date: 1765300000 });
    expect(await checking()).toBe(k0 + 19400);
    expect(await clearing()).toBe(c0 - 19400);
    expect((await send("payout.failed", { id: "po_ok", object: "payout", amount: 19400, currency: "usd", arrival_date: 1765300000, failure_message: "The bank account has been closed." })).body).toBe("failed payout recorded");
    expect((await send("payout.failed", { id: "po_ok", object: "payout", amount: 19400, currency: "usd", arrival_date: 1765300000 })).body).toBe("failed payout already recorded");
    expect(await checking()).toBe(k0);
    expect(await clearing()).toBe(c0);
    const row = (await base.query<{ status: string; failure_message: string; note: string }>(
      `select p.status, p.failure_message, t.private_note note from stripe_payouts p join transactions t on t.id = p.reversal_transaction_id where p.stripe_payout_id = 'po_ok'`,
    )).rows[0];
    expect(row).toMatchObject({ status: "failed", failure_message: "The bank account has been closed." });
    expect(row.note).toMatch(/sent back by the bank/);
    // Stripe pays it out again: the failed payout's line carries its part from here
    expect((await send("payout.paid", { id: "po_again", object: "payout", amount: 19400, currency: "usd", arrival_date: 1765500000 })).body).toBe("payout recorded");
    expect(await checking()).toBe(k0 + 19400);
    expect(await clearing()).toBe(c0 - 19400);
    expect(await balanced()).toBe(0);
  });

  it("a payout that fails before it was paid is noted with what it held, for the next payout", async () => {
    const inv3 = await invoiceFor(5000);
    await pay("pi_d3", inv3, 5000, "ch_d3");
    const c0 = await clearing(), k0 = await checking();
    expect((await send("payout.failed", { id: "po_never", object: "payout", amount: 5000, currency: "usd", arrival_date: 1765600000, failure_message: null })).body).toBe("failed payout noted: nothing had been recorded for it");
    expect(await clearing()).toBe(c0);
    expect((await send("payout.paid", { id: "po_later", object: "payout", amount: 5700, currency: "usd", arrival_date: 1765700000 })).body).toBe("payout recorded");
    expect(await checking()).toBe(k0 + 5000);
    expect(await clearing()).toBe(c0 - 5000);
    expect((await base.query<{ other_count: number }>(`select other_count from stripe_payouts where stripe_payout_id = 'po_later'`)).rows[0].other_count).toBe(1);
  });
});

describe("writing off an invoice after a lost dispute", () => {
  it("only lost disputes, once, for what's still owed; a credit memo against Bad debts closes the invoice", async () => {
    const inv2 = (await me.query<{ invoice_id: string }>(`select invoice_id from stripe_disputes where stripe_dispute_id = 'dp_2'`)).rows[0].invoice_id;
    await expect(writeOffDispute(me, co, "dp_1", today)).rejects.toThrow(/Only a lost dispute/); // won
    await expect(writeOffDispute(me, co, "dp_nope", today)).rejects.toThrow(/isn’t in these books/);
    expect(await disputesToWriteOff(me, co)).toEqual([expect.objectContaining({ disputeId: "dp_2", invoiceId: inv2, amountCents: 8000 })]);
    await expect(writeOffDispute(me, co, "dp_2", "2026-11-01")).rejects.toThrow(/before the invoice/);

    const id = await writeOffDispute(me, co, "dp_2", today);
    expect((await getTransaction(me, co, inv2, today))?.balance_cents).toBe(0);
    const cm = await getTransaction(me, co, id, today);
    expect(cm).toMatchObject({ txn_type: "credit_memo", total_cents: 8000, balance_cents: 0 });
    expect(cm?.lines[0]).toMatchObject({ account: "Bad debts", amount_cents: 8000 });
    expect(await acct((a) => a.name === "Bad debts")).toBe(8000);
    expect(await balanced()).toBe(0);
    expect(await disputesToWriteOff(me, co)).toEqual([]);
    await expect(writeOffDispute(me, co, "dp_2", today)).rejects.toThrow(/Nothing is left/);

    // it isn't an item credit memo, so the credit memo editor refuses it
    await expect(updateCreditMemo(me, co, id, { customerId: cust, txnDate: today, lines: [{ itemId: item, qty: "1", rateCents: "8000" }] })).rejects.toThrow(/can’t be edited/);
    // voiding the write-off opens the invoice again, and it can be written off again
    await voidTransaction(me, co, id);
    expect((await getTransaction(me, co, inv2, today))?.balance_cents).toBe(8000);
    expect((await disputesToWriteOff(me, co, inv2)).map((x) => x.disputeId)).toEqual(["dp_2"]);
  });

  it("someone outside these books sees nothing to write off and can't write it off", async () => {
    const stranger = asUser(base, await makeUser(base));
    expect(await disputesToWriteOff(stranger, co)).toEqual([]);
    await expect(writeOffDispute(stranger, co, "dp_2", today)).rejects.toThrow();
    expect((await disputesToWriteOff(me, co)).length).toBe(1);
  });
});
