import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact } from "@/lib/services/lists";
import { createInvoice } from "@/lib/services/transactions";
import { createBill } from "@/lib/services/purchases";
import { createCreditMemo, saveItem, updateInvoice } from "@/lib/services/sales";
import { voidTransaction } from "@/lib/services/accounting";
import { adjustInventory, onHand, stockHistory, stockSummary } from "@/lib/services/inventory";

// Inventory: buying adds stock at cost, selling takes it out at average cost into Cost of goods sold.

let base: BaseDb, me: Db, co: string, item: string, pat: string, supplier: string;
const acct = async (role: string) => (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and system_role = $2`, [co, role])).rows[0].id;
const balance = async (role: string) => Number((await me.query<{ b: string }>(
  `select coalesce(sum(e.debit_cents - e.credit_cents), 0)::text as b from ledger_entries e join accounts a on a.id = e.account_id where a.company_id = $1 and a.system_role = $2`, [co, role])).rows[0].b);
const stock = async () => (await stockSummary(me, co)).get(item)!;

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Stock Books", timezone: "America/New_York" });
  const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Product sales'`, [co])).rows[0]?.id
    ?? (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'income' limit 1`, [co])).rows[0].id;
  pat = await createContact(me, co, { kind: "customer", displayName: "Pat" });
  supplier = await createContact(me, co, { kind: "vendor", displayName: "Supplier" });
  item = await saveItem(me, co, null, {
    itemType: "inventory", name: "Propane tank", unitPriceCents: "4000", incomeAccountId: income, purchaseCostCents: "2000", expenseAccountId: await acct("cost_of_goods_sold"),
    startQty: 10, startDate: "2026-01-01",
  });
});

describe("inventory", () => {
  it("starts with its opening quantity at cost", async () => {
    expect(await stock()).toMatchObject({ qty: 10, value_cents: 20000, avg_cents: 2000 });
    expect(await balance("opening_balance_equity")).toBe(-20000);
  });

  it("buying adds to stock and to the Inventory asset, not an expense", async () => {
    await createBill(me, co, { vendorId: supplier, txnDate: "2026-02-01", dueDate: "2026-03-01", lines: [{ kind: "item", itemId: item, qty: "10", rateCents: "2600" }] });
    expect(await stock()).toMatchObject({ qty: 20, value_cents: 46000, avg_cents: 2300 });
    expect(await balance("inventory_asset")).toBe(46000);
    expect(await balance("cost_of_goods_sold")).toBe(0);
  });

  it("selling takes it out at average cost into Cost of goods sold; edits and voids put it right", async () => {
    const inv = await createInvoice(me, co, { customerId: pat, txnDate: "2026-03-01", dueDate: "2026-03-31", lines: [{ itemId: item, qty: "4", rateCents: "4000" }] });
    expect(await stock()).toMatchObject({ qty: 16, value_cents: 36800 });
    expect(await balance("cost_of_goods_sold")).toBe(9200);
    await updateInvoice(me, co, inv, { customerId: pat, txnDate: "2026-03-01", dueDate: "2026-03-31", lines: [{ itemId: item, qty: "5", rateCents: "4000" }] });
    expect(await stock()).toMatchObject({ qty: 15, value_cents: 34500 });
    expect(await balance("cost_of_goods_sold")).toBe(11500);
    await voidTransaction(me, co, inv);
    expect(await stock()).toMatchObject({ qty: 20, value_cents: 46000 });
    expect(await balance("cost_of_goods_sold")).toBe(0);
  });

  it("a credit memo puts stock back", async () => {
    await createInvoice(me, co, { customerId: pat, txnDate: "2026-04-01", dueDate: "2026-04-30", lines: [{ itemId: item, qty: "2", rateCents: "4000" }] });
    await createCreditMemo(me, co, { customerId: pat, txnDate: "2026-04-02", lines: [{ itemId: item, qty: "1", rateCents: "4000" }] });
    expect(await stock()).toMatchObject({ qty: 19, value_cents: 43700 });
    expect(await balance("cost_of_goods_sold")).toBe(2300);
  });

  it("a count that doesn't match is an adjustment at average cost", async () => {
    await adjustInventory(me, co, item, { date: "2026-05-01", newQty: 17 });
    expect(await stock()).toMatchObject({ qty: 17, value_cents: 39100 });
    expect(await balance("cost_of_goods_sold")).toBe(6900);
    expect(await adjustInventory(me, co, item, { date: "2026-05-01", newQty: 17 })).toBeNull();
    const h = await stockHistory(me, co, item);
    expect(h[0]).toMatchObject({ txn_type: "inventory_adjustment", qty: -2, onHand: 17 });
    expect((await onHand(me, co, { asOf: "2026-02-15" })).get(item)).toBe(20);
  });

  it("can't stop being inventory while some are on hand", async () => {
    await expect(saveItem(me, co, item, { itemType: "non_inventory", name: "Propane tank", expenseAccountId: await acct("cost_of_goods_sold") })).rejects.toThrow(/on hand/);
  });
});
