import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact } from "@/lib/services/lists";
import { createInvoice } from "@/lib/services/transactions";
import { saveItem } from "@/lib/services/sales";
import { stockSummary } from "@/lib/services/inventory";
import { closePurchaseOrder, createPurchaseOrder, getPurchaseOrder, listPurchaseOrders, lowStock, receivePurchaseOrder, runLowStock, sendPurchaseOrder } from "@/lib/services/purchase-orders";

// Purchase orders post nothing until received; receiving makes a linked bill that adds the stock.
// Low stock: one email when an item falls to its reorder point, and not again until restocked.

const t = captureTransport();
let base: BaseDb, me: Db, co: string, item: string, pat: string, supplier: string;
const acct = async (role: string) => (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and system_role = $2`, [co, role])).rows[0].id;
const entries = async () => (await me.query<{ n: number }>(`select count(*)::int as n from ledger_entries where company_id = $1`, [co])).rows[0].n;

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base, "owner@stock.test"));
  co = await createCompany(me, { name: "Reorder Books", timezone: "America/New_York" });
  const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'income' limit 1`, [co])).rows[0].id;
  pat = await createContact(me, co, { kind: "customer", displayName: "Pat" });
  supplier = await createContact(me, co, { kind: "vendor", displayName: "Gas Supply Co", email: "orders@gas.test" });
  item = await saveItem(me, co, null, {
    itemType: "inventory", name: "Propane tank", unitPriceCents: "4000", incomeAccountId: income, purchaseCostCents: "2000", expenseAccountId: await acct("cost_of_goods_sold"),
    startQty: 10, startDate: "2026-01-01", reorderPoint: 3, reorderQty: 12,
  });
});

describe("purchase orders", () => {
  it("is saved, emailed as a PDF, and posts nothing", async () => {
    const before = await entries();
    const id = await createPurchaseOrder(me, co, { vendorId: supplier, txnDate: "2026-03-01", expectedDate: "2026-03-10", lines: [{ itemId: item, qty: "12", rateCents: "1900" }] });
    expect(await entries()).toBe(before);
    const po = (await getPurchaseOrder(me, co, id))!;
    expect(po).toMatchObject({ status: "open", total_cents: 22800, vendor: { name: "Gas Supply Co" } });
    expect((await listPurchaseOrders(me, co, "open")).map((r) => r.id)).toEqual([id]);
    await sendPurchaseOrder(me, co, id, { to: "orders@gas.test" }, { transport: t });
    expect(t.sent.at(-1)!.subject).toMatch(/^Purchase order \d+ from Reorder Books$/);
    expect(t.sent.at(-1)!.attachments?.[0].name).toMatch(/^Purchase-order-\d+\.pdf$/);
    expect((await getPurchaseOrder(me, co, id))!.sent_at).toBeTruthy();
  });

  it("received: becomes a linked bill that adds the stock, and closes", async () => {
    const id = (await listPurchaseOrders(me, co, "open"))[0].id;
    const bill = await receivePurchaseOrder(me, co, id, "2026-03-08");
    expect((await stockSummary(me, co)).get(item)).toMatchObject({ qty: 22 });
    const po = (await getPurchaseOrder(me, co, id))!;
    expect(po).toMatchObject({ status: "closed", bill_id: bill });
    const b = (await me.query<{ total_cents: string; due_date: string }>(`select total_cents, due_date::text as due_date from transactions where id = $1`, [bill])).rows[0];
    expect(b).toEqual({ total_cents: 22800, due_date: "2026-04-07" });
    await expect(receivePurchaseOrder(me, co, id, "2026-03-09")).rejects.toThrow(/already received/);
    const other = await createPurchaseOrder(me, co, { vendorId: supplier, txnDate: "2026-03-02", lines: [{ itemId: item, qty: "1", rateCents: "1" }] });
    await closePurchaseOrder(me, co, other);
    expect((await listPurchaseOrders(me, co, "open"))).toEqual([]);
  });

  it("refuses a bad order", async () => {
    await expect(createPurchaseOrder(me, co, { vendorId: pat, txnDate: "2026-03-01", lines: [{ itemId: item, qty: "1", rateCents: "1" }] })).rejects.toThrow(/vendor/);
    await expect(createPurchaseOrder(me, co, { vendorId: supplier, txnDate: "2026-03-01", lines: [{ itemId: item, qty: "0", rateCents: "1" }] })).rejects.toThrow(/quantity/);
  });
});

describe("low stock", () => {
  it("warns once when it runs low, again only after a restock", async () => {
    expect(await runLowStock(base, { transport: t, backoffMs: [] })).toEqual({ sent: 0, failures: 0 });
    // sell 20 of 22: 2 left, under the reorder point of 3
    await createInvoice(me, co, { customerId: pat, txnDate: "2026-04-01", dueDate: "2026-04-30", lines: [{ itemId: item, qty: "20", rateCents: "4000" }] });
    const low = await lowStock(me, co);
    expect(low).toMatchObject([{ name: "Propane tank", qty: 2, reorder_point: 3, reorder_qty: 12, vendor_id: supplier }]);
    const n = t.sent.length;
    expect(await runLowStock(base, { transport: t, backoffMs: [] })).toEqual({ sent: 1, failures: 0 });
    expect(t.sent[n].to).toBe("owner@stock.test");
    expect(t.sent[n].subject).toBe("Reorder Books: Propane tank is running low");
    expect(t.sent[n].text).toContain("Propane tank: 2 on hand (reorder at 3)");
    expect(await runLowStock(base, { transport: t, backoffMs: [] })).toEqual({ sent: 0, failures: 0 });
    // restocked, then low again: a fresh warning
    const po = await createPurchaseOrder(me, co, { vendorId: supplier, txnDate: "2026-04-02", lines: [{ itemId: item, qty: "12", rateCents: "2000" }] });
    await receivePurchaseOrder(me, co, po, "2026-04-03");
    await runLowStock(base, { transport: t, backoffMs: [] });
    await createInvoice(me, co, { customerId: pat, txnDate: "2026-04-05", dueDate: "2026-04-30", lines: [{ itemId: item, qty: "12", rateCents: "4000" }] });
    expect(await runLowStock(base, { transport: t, backoffMs: [], now: new Date("2026-04-06T15:00:00Z") })).toEqual({ sent: 1, failures: 0 });
    expect(t.sent).toHaveLength(n + 2);
  });
});
