import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { saveItem } from "@/lib/services/sales";
import { createPayment, getTransaction } from "@/lib/services/transactions";
import { createStockItem } from "@/lib/services/stock";
import {
  feedbackPages, feedbackStats, listFeedback, markFeedbackRead, newFeedbackLink, openPoll, pollResults, publicFeedback, qrSvg, setFeedbackEnabled, submitFeedback, turnOnFeedback,
} from "@/lib/services/feedback";
import { getOrder, listOrders, makeDepositInvoice, makeFinalInvoice, saveOrder, setOrderStatus, upcomingStockNeeds } from "@/lib/services/catering";

let base: BaseDb, db: Db, me: string, co: string, walnut: string;
const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const voter = (n: number) => `voter-${String(n).padStart(12, "0")}`;

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  db = asUser(base, me);
  co = await createCompany(db, { name: "Cones & Tea", timezone: "America/Chicago" });
  walnut = await saveLocation(db, co, null, { name: "Walnut" });
  await saveLocation(db, co, null, { name: "Park" });
});

describe("customer feedback", () => {
  it("makes one page per shop, once, with a QR code for its link", async () => {
    expect(await turnOnFeedback(db, co)).toBe(2);
    expect(await turnOnFeedback(db, co)).toBe(0);
    const pages = await feedbackPages(db, co);
    expect(pages.map((p) => p.location).sort()).toEqual(["Park", "Walnut"]);
    expect(await qrSvg(`https://books.example.test/f/${pages[0].token}`)).toMatch(/^<svg/);
    expect(await publicFeedback(base, pages[0].token)).toMatchObject({ business: "Cones & Tea", poll: null });
    expect(await publicFeedback(base, "not-a-real-token-at-all")).toBeNull();
    expect(await publicFeedback(base, "../../etc")).toBeNull();
  });

  it("counts a vote once per phone, groups customers' own ideas, and keeps comments", async () => {
    await expect(openPoll(db, co, { question: "Next flavor?", options: ["Peach", " ", "Peach"] })).rejects.toThrow(/at least two/);
    const first = await openPoll(db, co, { question: "Next flavor?", options: ["Peach", "Lavender"] });
    const poll = await openPoll(db, co, { question: "Which flavor next week?", options: ["Peach cobbler", "Lavender honey", "Cookie butter"] });
    expect((await pollResults(db, co, first))!.closed_at).not.toBeNull();
    const page = (await feedbackPages(db, co)).find((p) => p.location === "Walnut")!;
    const pub = (await publicFeedback(base, page.token))!;
    expect(pub.poll!.id).toBe(poll);
    const [peach, lavender] = pub.poll!.options;
    expect(await submitFeedback(base, { token: page.token, voter: voter(1), optionId: peach.id }, "10.0.0.1")).toEqual({ voted: true, already: false, feedback: false });
    // the same phone again: its first vote stands
    expect(await submitFeedback(base, { token: page.token, voter: voter(1), optionId: lavender.id, rating: 5 }, "10.0.0.1")).toEqual({ voted: false, already: true, feedback: true });
    await submitFeedback(base, { token: page.token, voter: voter(2), optionId: peach.id }, "10.0.0.2");
    await submitFeedback(base, { token: page.token, voter: voter(3), idea: "Mango chili" }, "10.0.0.3");
    await submitFeedback(base, { token: page.token, voter: voter(4), idea: "mango CHILI", rating: 2, comment: "Line was long", contact: "pat@example.test" }, "10.0.0.4");
    // a vote for a flavor from another poll isn't counted
    const old = (await pollResults(db, co, first))!.options[0].id;
    await expect(submitFeedback(base, { token: page.token, voter: voter(5), optionId: old }, "10.0.0.5")).rejects.toThrow(/isn’t in the poll/);
    await expect(submitFeedback(base, { token: page.token, voter: voter(6) }, "10.0.0.6")).rejects.toThrow(/Pick a flavor/);
    const r = (await pollResults(db, co))!;
    expect(r.options.map((o) => [o.label, o.votes])).toEqual([["Peach cobbler", 2], ["Lavender honey", 0], ["Cookie butter", 0]]);
    expect(r.ideas).toEqual([{ idea: expect.stringMatching(/^mango chili$/i), votes: 2 }]);
    expect(r.total).toBe(4);
    const rows = await listFeedback(db, co, { unread: true });
    expect(rows.map((f) => [f.rating, f.comment, f.location])).toEqual([[2, "Line was long", "Walnut"], [5, null, "Walnut"]]);
    expect(await feedbackStats(db, co, "2000-01-01")).toMatchObject({ unread: 2, ratings: 2, average: 3.5 });
    await markFeedbackRead(db, co, [rows[0].id]);
    expect((await listFeedback(db, co, { unread: true })).length).toBe(1);
  });

  it("ignores bots, stops floods from one network, and closes when paused or replaced", async () => {
    const page = (await feedbackPages(db, co)).find((p) => p.location === "Park")!;
    expect(await submitFeedback(base, { token: page.token, voter: voter(20), rating: 1, website: "http://spam.test" }, "10.9.9.9")).toEqual({ voted: false, already: false, feedback: false });
    for (let i = 0; i < 12; i++) await submitFeedback(base, { token: page.token, voter: voter(100 + i), rating: 4 }, "10.1.1.1");
    await expect(submitFeedback(base, { token: page.token, voter: voter(200), rating: 4 }, "10.1.1.1")).rejects.toThrow(/Too many/);
    await setFeedbackEnabled(db, co, page.id, false);
    expect(await publicFeedback(base, page.token)).toBeNull();
    await expect(submitFeedback(base, { token: page.token, voter: voter(201), rating: 4 }, "10.2.2.2")).rejects.toThrow(/closed/);
    await setFeedbackEnabled(db, co, page.id, true);
    await newFeedbackLink(db, co, page.id);
    expect(await publicFeedback(base, page.token)).toBeNull();
  });

  it("is private to the business", async () => {
    const other = asUser(base, await makeUser(base, "other@example.test"));
    await createCompany(other, { name: "Someone Else", timezone: "America/Chicago" });
    expect(await listFeedback(other, co)).toEqual([]);
    expect(await feedbackPages(other, co)).toEqual([]);
  });
});

describe("catering orders", () => {
  let social: string, scoops: string, tubs: string, cones: string;
  beforeAll(async () => {
    social = await saveItem(db, co, null, { itemType: "service", name: "Ice cream social", unitPriceCents: "600", incomeAccountId: await acct("Service income") });
    scoops = await saveItem(db, co, null, { itemType: "service", name: "Delivery", unitPriceCents: "4000", incomeAccountId: await acct("Service income") });
    tubs = await createStockItem(db, co, { name: "Vanilla tub", unit: "tub", startQty: 3, locationId: walnut });
    cones = await createStockItem(db, co, { name: "Cones", unit: "box", startQty: 5, locationId: walnut });
  });

  it("books an event with a new customer, what it charges and the stock it takes", async () => {
    await expect(saveOrder(db, co, me, null, { title: "Party", eventDate: "2027-06-12", lines: [] })).rejects.toThrow(/Choose a customer/);
    const id = await saveOrder(db, co, me, null, {
      newCustomer: { name: "Smith family", email: "smith@example.test" }, locationId: walnut, title: "Smith birthday", eventDate: "2027-06-12", startTime: "14:30", guests: "40", deposit: "$100",
      lines: [{ itemId: social, qty: 40, rate: "6.00" }, { itemId: scoops, qty: 1, rate: "40" }],
      stock: [{ stockItemId: tubs, qty: 4 }, { stockItemId: cones, qty: 1 }, { stockItemId: tubs, qty: 1 }],
    });
    const o = (await getOrder(db, co, id))!;
    expect(o).toMatchObject({ customer: "Smith family", customer_email: "smith@example.test", start_time: "14:30", guests: 40, total_cents: 28000, deposit_cents: 10000, location: "Walnut" });
    expect(o.stock.map((s) => [s.name, s.qty, s.on_hand])).toEqual([["Cones", 1, 5], ["Vanilla tub", 5, 3]]);
    expect(await upcomingStockNeeds(db, co, { from: "2027-06-01", to: "2027-06-30" })).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Vanilla tub", needed: 5, on_hand: 3, short: 2 })]));
    // editing replaces the lines, not adds to them
    await saveOrder(db, co, me, id, { customerId: o.customer_id, locationId: walnut, title: "Smith birthday", eventDate: "2027-06-12", deposit: "100", lines: [{ itemId: social, qty: 50, rate: "6" }], stock: [{ stockItemId: tubs, qty: 6 }] });
    const o2 = (await getOrder(db, co, id))!;
    expect(o2.lines.length).toBe(1);
    expect(o2.total_cents).toBe(30000);
    expect(o2.stock.length).toBe(1);
  });

  it("invoices the deposit, then the rest with the deposit taken off", async () => {
    const [{ id }] = await listOrders(db, co, { from: "2027-06-01" });
    expect((await listOrders(db, co, { from: "2027-06-01" }))[0].deposit).toBe("to_send");
    const dep = await makeDepositInvoice(db, co, id, "2027-05-01");
    await expect(makeDepositInvoice(db, co, id, "2027-05-01")).rejects.toThrow(/already made/);
    const d = (await getTransaction(db, co, dep, "2027-05-01"))!;
    expect(Number(d.total_cents)).toBe(10000);
    expect(d.due_date).toBe("2027-05-08");
    expect((await listOrders(db, co, { from: "2027-06-01" }))[0].deposit).toBe("owed");
    await createPayment(db, co, { customerId: (await getOrder(db, co, id))!.customer_id, txnDate: "2027-05-03", depositToAccountId: await acct("Checking"), amountCents: 10000, applications: [{ invoiceId: dep, amountCents: 10000 }] });
    expect((await listOrders(db, co, { from: "2027-06-01" }))[0].deposit).toBe("paid");

    const fin = await makeFinalInvoice(db, co, id, "2027-06-13");
    const f = (await getTransaction(db, co, fin, "2027-06-13"))!;
    expect(Number(f.total_cents)).toBe(20000);
    const o = (await getOrder(db, co, id))!;
    expect(o.status).toBe("done");
    expect(o.final_invoice).toMatchObject({ total_cents: 20000, balance_cents: 20000 });
    // both invoices together put the order's full total in income
    const income = (await db.query<{ s: string }>(`select coalesce(sum(credit_cents - debit_cents), 0)::text as s from ledger_entries where company_id = $1 and transaction_id = any($2::uuid[]) and account_id = $3`, [co, [dep, fin], await acct("Service income")])).rows[0].s;
    expect(Number(income)).toBe(30000);
    await expect(makeFinalInvoice(db, co, id, "2027-06-13")).rejects.toThrow(/already made/);
  });

  it("refuses a deposit bigger than the order, and leaves cancelled orders off the list", async () => {
    const c = (await db.query<{ id: string }>(`select id from contacts where company_id = $1 and display_name = 'Smith family'`, [co])).rows[0].id;
    const id = await saveOrder(db, co, me, null, { customerId: c, title: "Tea for the office", eventDate: "2027-07-01", deposit: "500", lines: [{ itemId: social, qty: 10, rate: "6" }] });
    await expect(makeDepositInvoice(db, co, id, "2027-06-01")).rejects.toThrow(/more than the order/);
    await setOrderStatus(db, co, id, "cancelled");
    expect((await listOrders(db, co, { from: "2027-07-01" })).length).toBe(0);
    expect((await listOrders(db, co, { from: "2027-07-01", status: "all" })).length).toBe(1);
    await expect(makeDepositInvoice(db, co, id, "2027-06-01")).rejects.toThrow(/closed/);
  });
});
