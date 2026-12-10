import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact } from "@/lib/services/lists";
import { parseCsv } from "@/lib/banking/parse";
import { guessImportMapping, templateCsv } from "@/lib/import/fields";
import { planImport, runImport } from "@/lib/services/import";
import { stockSummary } from "@/lib/services/inventory";
import { addTrip, listTrips, mileageCsv, milesByMonth, repeatTrip, usualTrips } from "@/lib/services/mileage";

// Import customers, vendors and products from a CSV; and the faster mileage helpers.

let base: BaseDb, me: Db, uid: string, co: string;
const csv = (s: string) => { const [header, ...rows] = parseCsv(s); return { header, rows }; };

beforeAll(async () => {
  base = await freshDb();
  uid = await makeUser(base);
  me = asUser(base, uid);
  co = await createCompany(me, { name: "Import Books", timezone: "America/New_York" });
  await createContact(me, co, { kind: "customer", displayName: "Already Here" });
});

describe("spreadsheet import", () => {
  it("guesses columns from common headers, and the sample sheet round-trips", () => {
    expect(guessImportMapping("customers", ["Customer", "E-mail", "Phone Number", "Billing Street", "City", "State", "Zip Code"]))
      .toMatchObject({ displayName: 0, email: 1, phone: 2, line1: 3, city: 4, region: 5, postal: 6, notes: -1 });
    for (const k of ["customers", "vendors", "products"] as const) {
      const { header } = csv(templateCsv(k));
      expect(Object.values(guessImportMapping(k, header)).every((i) => i >= 0)).toBe(true);
    }
  });

  it("customers: new ones import, existing and repeated names are skipped, bad rows say why", async () => {
    const { header, rows } = csv(`Name,Email,City\nSmith Farms,jo@example.com,Springfield\nAlready Here,,\nsmith farms,,\n,x@example.com,\nBad Email,not-an-email,\n"Jones, Inc.",,Peoria\n`);
    const m = guessImportMapping("customers", header);
    const plan = await planImport(me, co, "customers", rows, m, "2026-12-06");
    expect(plan.map((p) => [p.row, p.status])).toEqual([[2, "new"], [3, "skip"], [4, "skip"], [5, "error"], [6, "error"], [7, "new"]]);
    expect(plan[4].message).toMatch(/isn't a valid email/);
    const r = await runImport(me, co, "customers", rows, m, "2026-12-06");
    expect(r).toMatchObject({ created: 2, skipped: 2 });
    expect(r.problems.map((p) => p.row)).toEqual([5, 6]);
    const c = (await me.query<{ emails: string[]; billing_address: { city: string } }>(`select emails, billing_address from contacts where company_id = $1 and display_name = 'Smith Farms'`, [co])).rows[0];
    expect(c).toMatchObject({ emails: ["jo@example.com"], billing_address: { city: "Springfield" } });
    // run again: nothing new
    expect(await runImport(me, co, "customers", rows, m, "2026-12-06")).toMatchObject({ created: 0, skipped: 4 });
  });

  it("vendors, with the 1099 flag", async () => {
    const { header, rows } = csv(`Vendor,1099,Account number\nValley Propane,yes,A-1\nTire Shop,,\n`);
    expect(await runImport(me, co, "vendors", rows, guessImportMapping("vendors", header), "2026-12-06")).toMatchObject({ created: 2 });
    const v = (await me.query<{ display_name: string; track_1099: boolean; account_number: string | null }>(`select display_name, track_1099, account_number from contacts where company_id = $1 and kind = 'vendor' order by display_name`, [co])).rows;
    expect(v).toEqual([{ display_name: "Tire Shop", track_1099: false, account_number: null }, { display_name: "Valley Propane", track_1099: true, account_number: "A-1" }]);
  });

  it("products: types, prices, accounts by name, and inventory with a starting quantity", async () => {
    const { header, rows } = csv([
      "Name,Type,Price,Cost,Income account,Qty on hand",
      "Delivery,Service,$45.00,,,",
      "Propane refill,,24.99,12.50,,",
      "20 lb tank,Inventory,59.99,30,,4",
      "Mystery,Gadget,1,,,",
      "Wrong account,Service,1,,Nope,",
      "Cheap,Service,abc,,,",
    ].join("\n"));
    const r = await runImport(me, co, "products", rows, guessImportMapping("products", header), "2026-12-06");
    expect(r.created).toBe(3);
    expect(r.problems.map((p) => p.message)).toEqual([
      'Type "Gadget" should be Service, Non-inventory or Inventory', 'No income account called "Nope"', 'Price "abc" isn\'t an amount',
    ]);
    const items = (await me.query<{ name: string; item_type: string; unit_price_cents: string; income: string; expense: string | null }>(
      `select i.name, i.item_type, i.unit_price_cents::int::text as unit_price_cents, ia.name as income, ea.name as expense
         from items i join accounts ia on ia.id = i.income_account_id left join accounts ea on ea.id = i.expense_account_id
        where i.company_id = $1 and i.name in ('Delivery','Propane refill','20 lb tank') order by i.name`, [co])).rows;
    expect(items).toEqual([
      { name: "20 lb tank", item_type: "inventory", unit_price_cents: "5999", income: "Product sales", expense: "Cost of goods sold" },
      { name: "Delivery", item_type: "service", unit_price_cents: "4500", income: "Service income", expense: null },
      { name: "Propane refill", item_type: "non_inventory", unit_price_cents: "2499", income: "Product sales", expense: "Product orders" },
    ]);
    const tank = (await me.query<{ id: string }>(`select id from items where company_id = $1 and name = '20 lb tank'`, [co])).rows[0].id;
    expect((await stockSummary(me, co)).get(tank)).toMatchObject({ qty: 4, value_cents: 12000 });
  });

  it("refuses a file without a name column, or too many rows", async () => {
    await expect(planImport(me, co, "customers", [["a"]], { displayName: -1 }, "2026-12-06")).rejects.toThrow(/name/);
    await expect(planImport(me, co, "customers", Array.from({ length: 2001 }, () => ["x"]), { displayName: 0 }, "2026-12-06")).rejects.toThrow(/up to 2,000/);
  });
});

describe("faster mileage", () => {
  it("usual trips, logging one again, by month, and the CSV", async () => {
    const shop = { startPlace: "Shop", endPlace: "Smith job", miles: 12.5, purpose: "business" as const, vehicle: "Truck" };
    const first = await addTrip(me, co, uid, { ...shop, date: "2026-11-03" });
    await addTrip(me, co, uid, { ...shop, date: "2026-11-10" });
    await addTrip(me, co, uid, { startPlace: "Home", endPlace: "Store", miles: 4, purpose: "personal", date: "2026-11-11" });
    await repeatTrip(me, co, uid, first, "2026-12-01");
    expect((await usualTrips(me, co))[0]).toMatchObject({ start_place: "Shop", end_place: "Smith job", distance_miles: 12.5, times: 3 });
    const trips = await listTrips(me, co, "2026-01-01", "2026-12-31");
    expect(trips[0]).toMatchObject({ trip_date: "2026-12-01", start_place: "Shop", distance_miles: 12.5 });
    expect(milesByMonth(trips, [{ from: null, cents: 70 }])).toEqual([
      { month: "2026-11", trips: 3, business: 25, personal: 4, cents: 1750 },
      { month: "2026-12", trips: 1, business: 12.5, personal: 0, cents: 875 },
    ]);
    const out = mileageCsv(trips, [{ from: null, cents: 70 }], "Log");
    expect(out).toContain("2026-11-03,Shop,Smith job,Business,Truck,12.5,,70,8.75");
    expect(out).toContain("Total,4,37.5,4,26.25");
  });
});
