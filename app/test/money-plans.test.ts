import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { saveCustomer, saveItem } from "@/lib/services/sales";
import { createInvoice } from "@/lib/services/transactions";
import { breakEven, moneyPlan, offSeason, removeFixedCost, saveFixedCost, savePlanSettings, saveSeason } from "@/lib/services/money-plans";

let base: BaseDb, owner: Db, staff: Db, me: string, staffId: string, co: string, walnut: string, park: string;

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  owner = asUser(base, me);
  co = await createCompany(owner, { name: "Cones & Tea", timezone: "America/Chicago" });
  staffId = await makeUser(base, "counter@example.test");
  staff = asUser(base, staffId);
  await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'staff')`, [co, staffId]);
  walnut = await saveLocation(owner, co, null, { name: "Walnut" });
  park = await saveLocation(owner, co, null, { name: "Park" });
});

describe("break-even and the off-season", () => {
  it("works out each shop's daily break-even from fixed costs, seasons and the variable share", async () => {
    const rent = await saveFixedCost(owner, co, null, { name: "Rent", monthly: "3,000.00", locationId: walnut });
    await saveFixedCost(owner, co, null, { name: "Insurance", monthly: 600, months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] });
    await saveFixedCost(owner, co, null, { name: "Summer help", monthly: "1200", locationId: park, months: [6, 7, 8] });
    await expect(saveFixedCost(owner, co, null, { name: "Bad", monthly: "lots" })).rejects.toThrow(/monthly amount/);
    await expect(saveFixedCost(staff, co, null, { name: "Sneaky", monthly: "1" })).rejects.toThrow();
    await saveSeason(owner, co, park, { openMonths: [5, 6, 7, 8, 9], daysAWeek: 6 });
    await savePlanSettings(owner, co, { variablePct: "25", setAside: "1000" });

    // July 2026: 31 days. Walnut open 31: (3000 + 600/2) / 0.75 = 4400 a month, ~141.94 a day. Park open 27: (1200 + 300) / 0.75 = 2000, ~74.07
    const be = await breakEven(owner, co, "2026-07-15");
    const w = be.shops.find((s) => s.name === "Walnut")!, p = be.shops.find((s) => s.name === "Park")!;
    expect(be.pct).toBe(0.25);
    expect([w.open_days, w.fixed_cents, w.month_needed_cents, w.daily_cents]).toEqual([31, 330000, 440000, 14194]);
    expect([p.open_days, p.fixed_cents, p.month_needed_cents, p.daily_cents]).toEqual([27, 150000, 200000, 7407]);
    // January: Park is closed, so Walnut carries all the insurance
    const jan = await breakEven(owner, co, "2027-01-15");
    expect(jan.shops.find((s) => s.name === "Park")!.daily_cents).toBeNull();
    expect(jan.shops.find((s) => s.name === "Walnut")!.fixed_cents).toBe(360000);

    // sales in the books count for the shop they're at
    const item = await saveItem(owner, co, null, { itemType: "service", name: "Cones", unitPriceCents: "20000", incomeAccountId: (await owner.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id });
    const cust = await saveCustomer(owner, co, null, { displayName: "Walk-in" });
    const inv = await createInvoice(owner, co, { customerId: cust, txnDate: "2026-07-14", dueDate: "2026-07-14", lines: [{ itemId: item, qty: "1", rateCents: "20000" }] });
    await base.query(`update transactions set location_id = $2 where id = $1`, [inv, walnut]);
    const be2 = await breakEven(owner, co, "2026-07-15");
    expect(be2.shops.find((s) => s.name === "Walnut")).toMatchObject({ yesterday_cents: 20000, mtd_sales_cents: 20000, days_above: 1, days_with_sales: 1 });
    expect(be2.shops.find((s) => s.name === "Park")!.yesterday_cents).toBe(0);

    await removeFixedCost(owner, co, rent);
    expect((await moneyPlan(owner, co, "2026-07-15")).costs.length).toBe(2);
  });

  it("plans the slow months from last year's sales", async () => {
    const o = await offSeason(owner, co, "2027-07-15");
    expect(o.months[0]).toMatchObject({ month: 7, year: 2027, sales_cents: 20000, from: "last year", variable_cents: 5000, fixed_cents: 180000, left_cents: 20000 - 5000 - 180000 });
    expect(o.months[6]).toMatchObject({ month: 1, year: 2028, sales_cents: 0, fixed_cents: 60000, left_cents: -60000 });
    expect(o.shortfall_cents).toBe(o.months.reduce((s, m) => s + Math.max(0, -m.left_cents), 0));
    expect(o.set_aside_cents).toBe(100000);
    expect(o.still_to_save_cents).toBe(o.shortfall_cents - 100000);
  });
});
