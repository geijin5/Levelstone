import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany, getCompany } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { saveCustomer, saveItem } from "@/lib/services/sales";
import { saveVendor } from "@/lib/services/purchases";
import { createInvoice } from "@/lib/services/transactions";
import { createStockItem, listStock, recordMove, undoMove } from "@/lib/services/stock";
import { addStarterLists, getRun, listChecklists, openRun, saveChecklist, setCheck } from "@/lib/services/checklists";
import { getOrder, listOrders, makeDepositInvoice, saveOrder } from "@/lib/services/catering";
import { startCount, setCountLine } from "@/lib/services/stock-count";
import { staffMayOpen } from "@/lib/auth/staff-pages";
import { can } from "@/lib/auth/permissions";

let base: BaseDb, owner: Db, staff: Db, viewer: Db, me: string, staffId: string, co: string, walnut: string, vanilla: string, social: string;
const count = async (db: Db, sql: string) => Number((await db.query<{ n: string }>(`select count(*)::text as n from (${sql}) x`, [co])).rows[0].n);

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  owner = asUser(base, me);
  co = await createCompany(owner, { name: "Cones & Tea", timezone: "America/Chicago" });
  staffId = await makeUser(base, "counter@example.test");
  staff = asUser(base, staffId);
  const viewerId = await makeUser(base, "viewer@example.test");
  viewer = asUser(base, viewerId);
  await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'staff'), ($1,$3,'reports_only')`, [co, staffId, viewerId]);
  walnut = await saveLocation(owner, co, null, { name: "Walnut" });
  vanilla = await createStockItem(owner, co, { name: "Vanilla tub", unit: "tub", startQty: 4, locationId: walnut });
  social = await saveItem(owner, co, null, { itemType: "service", name: "Ice cream social", unitPriceCents: "600", incomeAccountId: (await owner.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id });
  await saveVendor(owner, co, null, { displayName: "Dairy Supply" });
  const cust = await saveCustomer(owner, co, null, { displayName: "Walk-in Pat" });
  await createInvoice(owner, co, { customerId: cust, txnDate: "2026-12-01", dueDate: "2026-12-15", lines: [{ itemId: social, qty: "1", rateCents: "600" }] });
});

describe("shop staff", () => {
  it("sign in to their company as staff", async () => {
    expect((await getCompany(staff))?.role).toBe("staff");
    expect(can("staff", "shop")).toBe(true);
    expect(can("staff", "write")).toBe(false);
    expect(can("staff", "read")).toBe(false);
  });

  it("can't read the books, the bank, vendors or the people", async () => {
    for (const t of ["accounts", "transactions", "ledger_entries", "bank_accounts", "bank_feed_txns", "square_sales", "stock_square_links", "attachments", "email_messages", "audit_events"]) {
      expect(await count(staff, `select 1 from ${t} where company_id = $1`), t).toBe(0);
    }
    expect(await count(staff, `select 1 from contacts where company_id = $1 and kind = 'vendor'`)).toBe(0);
    expect(await count(staff, `select 1 from contacts where company_id = $1 and kind = 'customer'`)).toBe(1);
    expect(await count(staff, `select 1 from company_members where company_id = $1`)).toBe(1);
    // the owner and a view-only member still see everything
    expect(await count(owner, `select 1 from transactions where company_id = $1`)).toBeGreaterThan(0);
    expect(await count(viewer, `select 1 from accounts where company_id = $1`)).toBeGreaterThan(0);
    expect(await count(viewer, `select 1 from company_members where company_id = $1`)).toBe(3);
  });

  it("scan and count stock, and undo only their own changes", async () => {
    const own = await recordMove(staff, co, { itemId: vanilla, kind: "used", qty: 1, locationId: walnut });
    expect(own.onHand).toBe(3);
    const ownerMove = await recordMove(owner, co, { itemId: vanilla, kind: "received", qty: 2, locationId: walnut });
    await expect(undoMove(staff, co, ownerMove.id!)).rejects.toThrow(/can’t be undone/);
    await undoMove(staff, co, own.id!);
    expect((await listStock(staff, co, { id: vanilla }))[0].on_hand).toBe(6);
    const c = await startCount(staff, co, staffId, walnut);
    expect(await setCountLine(staff, co, staffId, { countId: c, itemId: vanilla, counted: 5 })).toEqual({ expected: 6, counted: 5, diff: -1 });
    // but not add items or change what they cost
    await expect(createStockItem(staff, co, { name: "Cones", unit: "box" })).rejects.toThrow();
    expect((await staff.query(`update stock_items set unit_cost_cents = 1 where id = $1 returning id`, [vanilla])).rows.length).toBe(0);
  });

  it("fill in a checklist, but not change the lists", async () => {
    await addStarterLists(owner, co);
    const opening = (await listChecklists(staff, co)).find((l) => l.name === "Opening")!;
    const run = await openRun(staff, co, staffId, { checklistId: opening.id, locationId: walnut, date: "2026-12-27" });
    const tick = (await getRun(staff, co, run))!.items.find((i) => i.kind === "tick")!;
    await setCheck(staff, co, staffId, { runId: run, itemId: tick.id, done: true });
    expect((await getRun(owner, co, run))!.checks.find((k) => k.item_id === tick.id)).toMatchObject({ done_by: staffId });
    await expect(saveChecklist(staff, co, { name: "Mine", schedule: "daily" })).rejects.toThrow();
  });

  it("book catering with a new customer and see the deposit's status, but not make invoices", async () => {
    const id = await saveOrder(staff, co, staffId, null, { newCustomer: { name: "Town Library" }, locationId: walnut, title: "Library social", eventDate: "2027-07-10", deposit: "50", lines: [{ itemId: social, qty: 20, rate: "6" }], stock: [{ stockItemId: vanilla, qty: 3 }] });
    await expect(makeDepositInvoice(staff, co, id, "2027-06-01")).rejects.toThrow();
    expect((await listOrders(staff, co, { from: "2027-07-01" }))[0].deposit).toBe("to_send");
    await makeDepositInvoice(owner, co, id, "2027-06-01");
    expect((await listOrders(staff, co, { from: "2027-07-01" }))[0].deposit).toBe("owed");
    expect((await getOrder(staff, co, id))!.deposit_invoice).toMatchObject({ total_cents: 5000 });
    // that one invoice, and no others
    expect(await count(staff, `select 1 from transactions where company_id = $1`)).toBe(1);
    expect(await count(staff, `select 1 from contacts where company_id = $1 and kind = 'customer'`)).toBe(2);
    expect((await staff.query(`update contacts set display_name = 'x' where company_id = $1 returning id`, [co])).rows.length).toBe(0);
  });

  it("stay on their own pages", () => {
    for (const p of ["/", "/stock", "/stock/scan", "/stock/count", "/stock/shopping", "/stock/alerts", "/checklists", "/checklists/history", "/catering", "/catering/new", "/feedback",
      "/stock/0b7c1a5e-1111-4222-8333-944455556666", "/catering/0b7c1a5e-1111-4222-8333-944455556666/edit", "/checklists/runs/0b7c1a5e-1111-4222-8333-944455556666"]) expect(staffMayOpen(p), p).toBe(true);
    for (const p of ["/banking", "/sales", "/sales/invoices/new", "/reports", "/reports/profit-and-loss", "/expenses", "/settings", "/settings/users", "/search", "/stock/square", "/stock/menu", "/stock/new", "/stock/profit", "/checklists/setup", "/accounting/accounts", "/stockx", "/catering/new/x"]) expect(staffMayOpen(p), p).toBe(false);
  });
});
