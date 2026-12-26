import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation, setTransactionLocation } from "@/lib/services/locations";
import { createJournalEntry } from "@/lib/services/accounting";
import { connectSquare } from "@/lib/services/square-feed";
import { createStockItem, listStock, receiveMany, recordMove, recordTransfer, setUnitCost, shoppingList, shoppingText, stockHistory, undoMove } from "@/lib/services/stock";
import { refreshSquareCatalog, saleLines, setSquareLinks, syncSquareStock } from "@/lib/services/stock-square";
import { bestSellers, itemProfits, seasonal } from "@/lib/services/sales-insights";
import type { SquareApi, SquareCatalogEntry, SquareOrder, SquareStockApi } from "@/lib/banking/square";

let base: BaseDb, db: Db, co: string, walnut: string, park: string;
const item = async (id: string) => (await listStock(db, co, { id }))[0];
const at = async (id: string, loc: string) => (await item(id)).by_location.find((b) => b.location_id === loc)?.qty ?? 0;
const money = (c: number) => ({ amount: c, currency: "USD" });

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Cones & Tea", timezone: "America/Chicago" });
  walnut = await saveLocation(db, co, null, { name: "Walnut" });
  park = await saveLocation(db, co, null, { name: "Park" });
});

describe("moving stock between shops", () => {
  it("takes it out of one and puts it in the other, as one change that undoes as one", async () => {
    const cones = await createStockItem(db, co, { name: "Cake cones", unit: "box", barcode: "072945601222", startQty: 10, locationId: walnut });
    const r = await recordTransfer(db, co, { itemId: cones, fromId: walnut, toId: park, qty: 4, source: "scan" });
    expect(r).toMatchObject({ onHandFrom: 6, onHandTo: 4 });
    expect((await item(cones)).on_hand).toBe(10);
    const h = await stockHistory(db, co, cones);
    expect(h.filter((m) => m.kind === "moved").map((m) => [m.location, m.qty, m.other_location]).sort()).toEqual([["Park", 4, "Walnut"], ["Walnut", -4, "Park"]]);
    await undoMove(db, co, r.id);
    expect([await at(cones, walnut), await at(cones, park)]).toEqual([10, 0]);
    await expect(recordTransfer(db, co, { itemId: cones, fromId: walnut, toId: walnut, qty: 1 })).rejects.toThrow(/two different shops/);
    const stranger = asUser(base, await makeUser(base));
    await expect(recordTransfer(stranger, co, { itemId: cones, fromId: walnut, toId: park, qty: 1 })).rejects.toThrow();
  });
});

describe("shopping list", () => {
  let syrup: string, cups: string, tea: string;
  beforeAll(async () => {
    syrup = await createStockItem(db, co, { name: "Red Bull syrup", unit: "bottle", reorderAt: 2, orderUpTo: 6, buyFrom: "Webstaurant", unitCost: "$18.00", startQty: 1, locationId: walnut });
    cups = await createStockItem(db, co, { name: "16 oz cups", unit: "sleeve", reorderAt: 3, buyFrom: "Sam's Club", startQty: 5, locationId: walnut });
    tea = await createStockItem(db, co, { name: "Mango tea mix", unit: "bag", reorderAt: 1, orderUpTo: 4, startQty: 1, locationId: park });
    await recordMove(db, co, { itemId: cups, kind: "received", qty: 1, locationId: park });
  });

  it("lists what's low, grouped by where it's bought, with how many brings it back up", async () => {
    const all = await shoppingList(db, co);
    expect(all.map((r) => [r.name, r.buy_from, r.suggest])).toEqual([["Red Bull syrup", "Webstaurant", 5], ["Mango tea mix", null, 3]]);
    // at Park only 1 sleeve of cups is there, under 3
    expect((await shoppingList(db, co, { locationId: park })).map((r) => r.name)).toEqual(["16 oz cups", "Red Bull syrup", "Mango tea mix"]);
    expect((await shoppingList(db, co, { all: true })).length).toBeGreaterThanOrEqual(4);
    expect(shoppingText([{ name: "Red Bull syrup", unit: "bottle", buy_from: "Webstaurant", qty: "5" }, { name: "Mango tea mix", unit: "bag", buy_from: null, qty: "" }], "Shopping list"))
      .toBe("Shopping list\n\nWebstaurant\n- Red Bull syrup: 5 bottle\n\nAnywhere\n- Mango tea mix");
  });

  it("adds what was bought to the shop's stock", async () => {
    expect(await receiveMany(db, co, { locationId: walnut, lines: [{ itemId: syrup, qty: 5 }, { itemId: tea, qty: 3 }] })).toBe(2);
    expect(await at(syrup, walnut)).toBe(6);
    expect(await at(tea, walnut)).toBe(3);
    expect((await shoppingList(db, co)).map((r) => r.name)).toEqual([]);
    await expect(receiveMany(db, co, { locationId: walnut, lines: [] })).rejects.toThrow(/Tick what you bought/);
  });

  it("keeps a unit's cost to a tenth of a cent", async () => {
    expect((await item(syrup)).unit_cost_cents).toBe(1800);
    expect(await setUnitCost(db, co, syrup, "0.0834")).toBe(8.3);
    expect(await setUnitCost(db, co, syrup, "")).toBeNull();
    await expect(setUnitCost(db, co, syrup, "abc")).rejects.toThrow(/amount/);
    await setUnitCost(db, co, syrup, "18");
  });
});

describe("what sells", () => {
  let conn: string;
  const catalog: SquareCatalogEntry[] = [
    { id: "V-CONE", kind: "variation", name: "Ice cream cone", option: "Single", sku: null, upc: null, priceCents: 450 },
    { id: "V-TEA", kind: "variation", name: "Loaded tea", option: "Large", sku: null, upc: null, priceCents: 700 },
    { id: "MOD-RB", kind: "modifier", name: "Add Red Bull", option: "Extras", sku: null, upc: null, priceCents: 150 },
  ];
  // Friday Dec 4 2026 at 3 pm in Chicago is 21:00 UTC
  const orders: SquareOrder[] = [
    { id: "O1", location_id: "SQ-W", closed_at: "2026-12-04T21:00:00Z", line_items: [
      { uid: "a", catalog_object_id: "V-CONE", name: "Ice cream cone", variation_name: "Single", quantity: "2", gross_sales_money: money(900) },
      { uid: "b", catalog_object_id: "V-TEA", name: "Loaded tea", variation_name: "Large", quantity: "1", gross_sales_money: money(850),
        modifiers: [{ uid: "m", catalog_object_id: "MOD-RB", name: "Add Red Bull", total_price_money: money(150) }] },
    ] },
    { id: "O2", location_id: "SQ-P", closed_at: "2026-12-05T01:30:00Z", line_items: [{ uid: "a", catalog_object_id: "V-CONE", name: "Ice cream cone", variation_name: "Single", quantity: "1", gross_sales_money: money(450) }] },
    { id: "O3", location_id: "SQ-W", closed_at: "2026-12-05T18:00:00Z", returns: [{ return_line_items: [{ uid: "r", catalog_object_id: "V-CONE", name: "Ice cream cone", variation_name: "Single", quantity: "1", gross_return_money: money(450) }] }] },
  ];
  const api: SquareStockApi = {
    async refresh() { return { access: "tok", refresh: "r", expiresAt: "2099-01-01T00:00:00Z" }; },
    async locations() { return [{ id: "SQ-W", name: "Walnut" }, { id: "SQ-P", name: "Park" }]; },
    async catalog() { return catalog; },
    async orders(_t, _l, b, e) { return orders.filter((o) => o.closed_at! >= b && o.closed_at! < e); },
  };
  const fakeMoney = (): SquareApi => ({
    authorizeUrl: () => "", async exchange() { return { access: "tok", refresh: "r", expiresAt: "2099-01-01T00:00:00Z", merchantId: "M9" }; },
    async refresh() { return { access: "tok", refresh: "r", expiresAt: "2099-01-01T00:00:00Z" }; }, async revoke() {},
    async merchant() { return { id: "M9", name: "Cones", currency: "USD" }; }, async locations() { return [{ id: "SQ-W", name: "Walnut" }]; },
    async payments() { return []; }, async refunds() { return []; }, async payouts() { return []; }, async payoutEntries() { return []; },
  });

  beforeAll(async () => {
    conn = await connectSquare(base, db, co, "c", { startDate: "2026-12-01", target: "new", connectionId: null }, fakeMoney());
    await base.query(`update bank_connections set location_map = $2 where id = $1`, [conn, JSON.stringify({ "SQ-W": walnut, "SQ-P": park })]);
    await refreshSquareCatalog(base, conn, api);
    const cone = await createStockItem(db, co, { name: "Sugar cones", unit: "cone", barcode: "1234567", unitCost: "0.25" });
    const vanilla = await createStockItem(db, co, { name: "Vanilla", unit: "tub", madeHere: true, unitCost: "40" });
    const can = await createStockItem(db, co, { name: "Red Bull can", unit: "can", barcode: "7654321", unitCost: "1.10" });
    const teaMix = await createStockItem(db, co, { name: "Tea base", unit: "jug", madeHere: true });
    await setSquareLinks(db, co, { connectionId: conn, objectId: "V-CONE", links: [{ stockItemId: cone, perSale: 1 }, { stockItemId: vanilla, perSale: 0.05 }] });
    await setSquareLinks(db, co, { connectionId: conn, objectId: "MOD-RB", links: [{ stockItemId: can, perSale: 1 }] });
    await setSquareLinks(db, co, { connectionId: conn, objectId: "V-TEA", links: [{ stockItemId: teaMix, perSale: 0.1 }] });
  });

  it("splits an order into items and add-ons, and a refund comes off", () => {
    expect(saleLines(orders[0]).map((l) => [l.ref, l.kind, l.name, l.option, l.qty, l.grossCents])).toEqual([
      ["square:O1:a", "item", "Ice cream cone", "Single", 2, 900],
      ["square:O1:b", "item", "Loaded tea", "Large", 1, 700],
      ["square:O1:b:mm", "addon", "Add Red Bull", null, 1, 150],
    ]);
    expect(saleLines(orders[2])).toEqual([{ ref: "square:ret:O3:0:r", objectId: "V-CONE", kind: "item", name: "Ice cream cone", option: "Single", qty: -1, grossCents: -450 }]);
  });

  it("shows each item's price, what it uses up, and what's left", async () => {
    const p = Object.fromEntries((await itemProfits(db, co)).map((x) => [x.object_id, x]));
    // a cone and a twentieth of a $40 tub: 25¢ + $2.00
    expect(p["V-CONE"]).toMatchObject({ price_cents: 450, cost_cents: 225, profit_cents: 225, margin: 0.5, complete: true });
    expect(p["MOD-RB"]).toMatchObject({ price_cents: 150, cost_cents: 110, profit_cents: 40 });
    // the tea base has no cost yet, so there's no profit to show
    expect(p["V-TEA"]).toMatchObject({ price_cents: 700, cost_cents: null, profit_cents: null, complete: false });
  });

  it("keeps every sale line from Square and ranks what sold, with busy times in the shop's time zone", async () => {
    // the sync reads back 90 days the first time
    expect(await syncSquareStock(base, conn, api, new Date("2026-12-06T00:00:00Z"))).toMatchObject({ orders: 3 });
    expect(await syncSquareStock(base, conn, api, new Date("2026-12-06T01:00:00Z"))).toEqual({ moves: 0, orders: 0 });
    const b = await bestSellers(db, co, { from: "2026-12-01", to: "2026-12-07", tz: "America/Chicago" });
    expect(b.items.map((i) => [i.name, i.qty, i.gross_cents, i.profit_cents])).toEqual([
      ["Ice cream cone", 2, 900, 450], ["Loaded tea", 1, 700, null], ["Add Red Bull", 1, 150, 40],
    ]);
    expect(b.total).toEqual({ gross_cents: 1750, orders: 3, days: 7 });
    expect(b.shops.map((s) => [s.name, s.gross_cents])).toEqual([["Walnut", 1300], ["Park", 450]]);
    // O1: Friday 3 pm; O2: Friday 7:30 pm in Chicago (Saturday 1:30 am UTC)
    expect(b.grid.filter((g) => g.gross_cents > 0).map((g) => [g.dow, g.hour, g.gross_cents]).sort()).toEqual([[4, 15, 1750], [4, 19, 450]]);
    expect(b.since).toBe("2026-12-04");
    const parkOnly = await bestSellers(db, co, { from: "2026-12-01", to: "2026-12-07", tz: "America/Chicago", locationId: park });
    expect(parkOnly.items.map((i) => i.name)).toEqual(["Ice cream cone"]);
  });
});

describe("this year against last", () => {
  it("adds up income by month and by shop, and compares the year so far with the same days last year", async () => {
    const acct = async (type: string) => (await base.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = $2 order by name limit 1`, [co, type])).rows[0].id;
    const [income, bank] = [await acct("income"), await acct("bank")];
    const sale = async (date: string, cents: number, loc: string | null) => {
      const id = await createJournalEntry(db, co, { txnDate: date, lines: [{ accountId: bank, debitCents: cents }, { accountId: income, creditCents: cents }] });
      if (loc) await setTransactionLocation(db, co, id, loc);
    };
    await sale("2025-07-10", 100_000, walnut);
    await sale("2025-12-03", 20_000, walnut);
    await sale("2025-12-20", 30_000, park);
    await sale("2026-07-12", 150_000, walnut);
    await sale("2026-12-02", 25_000, park);
    const s = await seasonal(db, co, { year: 2026, today: "2026-12-10" });
    expect(s.months[6]).toMatchObject({ month: 7, this_cents: 150_000, last_cents: 100_000, last_same_days_cents: null });
    expect(s.months[11]).toEqual({ month: 12, this_cents: 25_000, last_cents: 50_000, last_same_days_cents: 20_000 });
    expect(s.through).toEqual({ this: "2026-12-10", last: "2025-12-10" });
    expect(s.shops.map((x) => [x.name, x.this_cents, x.last_cents])).toEqual([["Walnut", 150_000, 120_000], ["Park", 25_000, 0]]);
    const park26 = await seasonal(db, co, { year: 2026, today: "2026-12-10", locationId: park });
    expect(park26.months[11]).toMatchObject({ this_cents: 25_000, last_cents: 30_000 });
    const full25 = await seasonal(db, co, { year: 2025, today: "2026-12-10" });
    expect(full25.through).toEqual({ this: "2025-12-31", last: "2024-12-31" });
  });
});

describe("website menu", () => {
  it("shares names and in stock or not for the items ticked, at the shop chosen, and the link can be replaced or paused", async () => {
    const { menuSettings, newMenuLink, publicMenu, saveMenu, setMenuItem } = await import("@/lib/services/stock-menu");
    const choc = await createStockItem(db, co, { name: "Chocolate tub", unit: "tub", madeHere: true, startQty: 2, locationId: walnut });
    const mint = await createStockItem(db, co, { name: "Mint tub", unit: "tub", madeHere: true, startQty: 1, locationId: park });
    await createStockItem(db, co, { name: "Napkins", unit: "pack", startQty: 9, locationId: walnut });
    await setMenuItem(db, co, choc, { onMenu: true, menuName: "Chocolate", menuGroup: "Ice cream" });
    await setMenuItem(db, co, mint, { onMenu: true, menuName: "Mint chip", menuGroup: "Ice cream" });
    expect((await menuSettings(db, co)).token).toBeNull();
    const tok = await saveMenu(db, co, { enabled: true, locationId: walnut });
    expect(tok).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const m = await publicMenu(base, tok);
    expect(m!.groups).toEqual([{ name: "Ice cream", items: [{ name: "Chocolate", available: true }, { name: "Mint chip", available: false }] }]);
    expect(JSON.stringify(m)).not.toMatch(/Napkins|"qty"|on_hand/);
    await saveMenu(db, co, { enabled: true, locationId: null });
    expect((await publicMenu(base, tok))!.groups[0].items.map((i) => i.available)).toEqual([true, true]);
    await recordMove(db, co, { itemId: choc, kind: "used", qty: 2, locationId: walnut });
    expect((await publicMenu(base, tok))!.groups[0].items[0]).toEqual({ name: "Chocolate", available: false });
    const tok2 = await newMenuLink(db, co);
    expect(await publicMenu(base, tok)).toBeNull();
    expect(await publicMenu(base, tok2)).not.toBeNull();
    await saveMenu(db, co, { enabled: false, locationId: null });
    expect(await publicMenu(base, tok2)).toBeNull();
    expect(await publicMenu(base, "short")).toBeNull();
    const stranger = asUser(base, await makeUser(base));
    expect((await menuSettings(stranger, co)).token).toBeNull();
    await expect(setMenuItem(stranger, co, choc, { onMenu: false })).rejects.toThrow();
  });

  it("builds a script for the website with the feed's address and no raw colours that break on a strict page", async () => {
    const { menuWidgetJs } = await import("@/lib/stock/menu-widget");
    const js = menuWidgetJs("https://books.example.com/menu/abc");
    expect(js).toContain('var FEED = "https://books.example.com/menu/abc";');
    expect(() => new Function(js)).not.toThrow();
  });
});
