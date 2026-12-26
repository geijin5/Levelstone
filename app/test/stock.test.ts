import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { connectSquare } from "@/lib/services/square-feed";
import { addBarcode, createStockItem, listStock, lookupCode, lowStock, makeLabelCode, recordMove, stockHistory, undoMove } from "@/lib/services/stock";
import { orderMoves, refreshSquareCatalog, setSquareLinks, stockSquareState, syncAllSquareStock, syncSquareStock } from "@/lib/services/stock-square";
import { SquareError, type SquareApi, type SquareCatalogEntry, type SquareOrder, type SquareStockApi } from "@/lib/banking/square";

let base: BaseDb, db: Db, co: string, walnut: string, park: string;
const total = async (id: string) => (await listStock(db, co, { id }))[0];

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Cones & Tea", timezone: "America/Chicago" });
  walnut = await saveLocation(db, co, null, { name: "Walnut" });
  park = await saveLocation(db, co, null, { name: "Park" });
});

describe("stock", () => {
  let vanilla: string, redBull: string;

  it("gives things labelled here their own code, and bought things keep the maker's", async () => {
    vanilla = await createStockItem(db, co, { name: "Vanilla ice cream", unit: "tub", madeHere: true, shelfDays: 14, reorderAt: 2 });
    const mango = await createStockItem(db, co, { name: "Mango loaded tea", unit: "jug", madeHere: true });
    redBull = await createStockItem(db, co, { name: "Red Bull 8.4 oz", unit: "can", barcode: "611269991000", reorderAt: 24, startQty: 30, locationId: walnut });
    const [v, m] = [await total(vanilla), await total(mango)];
    expect(v.codes.map((c) => c.code)).toEqual(["LS000001"]);
    expect(m.codes.map((c) => c.code)).toEqual(["LS000002"]);
    expect(await makeLabelCode(db, co, vanilla)).toBe("LS000003");
    expect((await total(redBull)).on_hand).toBe(30);
    await expect(createStockItem(db, co, { name: "Vanilla ice cream" })).rejects.toThrow(/already an item/);
  });

  it("finds an item by its barcode however the scanner reads it, and a case counts as 24", async () => {
    await addBarcode(db, co, redBull, { code: "0611269101713", perScan: 24, label: "Case of 24" });
    expect(await lookupCode(db, co, "0611269991000", walnut)).toMatchObject({ itemId: redBull, perScan: 1, onHand: 30 });
    expect(await lookupCode(db, co, "611269101713", walnut)).toMatchObject({ itemId: redBull, perScan: 24, label: "Case of 24" });
    expect(await lookupCode(db, co, "999", walnut)).toBeNull();
    await expect(addBarcode(db, co, vanilla, { code: "611269991000" })).rejects.toThrow(/already on Red Bull/);
  });

  it("keeps each shop's count apart; a count sets the number, and a scan can be undone", async () => {
    await recordMove(db, co, { itemId: vanilla, kind: "received", qty: 6, locationId: walnut, source: "scan" });
    await recordMove(db, co, { itemId: vanilla, kind: "received", qty: 3, locationId: park });
    const used = await recordMove(db, co, { itemId: vanilla, kind: "used", qty: 1, locationId: walnut, source: "scan" });
    expect(used.onHand).toBe(5);
    expect(await recordMove(db, co, { itemId: vanilla, kind: "count", qty: 4, locationId: walnut })).toMatchObject({ onHand: 4 });
    expect(await recordMove(db, co, { itemId: vanilla, kind: "count", qty: 4, locationId: walnut })).toEqual({ id: null, onHand: 4 });
    await recordMove(db, co, { itemId: vanilla, kind: "waste", qty: 0.5, locationId: park, note: "freezer door" });
    const v = await total(vanilla);
    expect(v.on_hand).toBe(6.5);
    expect(Object.fromEntries(v.by_location.map((b) => [b.location_id, b.qty]))).toEqual({ [walnut]: 4, [park]: 2.5 });
    await undoMove(db, co, used.id!);
    expect((await stockHistory(db, co, vanilla)).map((h) => [h.kind, h.qty])).toEqual([["waste", -0.5], ["count", -1], ["received", 3], ["received", 6]]);
  });

  it("says what's low", async () => {
    await recordMove(db, co, { itemId: redBull, kind: "sold", qty: 7, locationId: walnut });
    expect((await lowStock(db, co)).map((i) => i.name)).toEqual(["Red Bull 8.4 oz"]);
  });

  it("is only for the company's own people, and viewers only look", async () => {
    const stranger = asUser(base, await makeUser(base));
    expect(await listStock(stranger, co)).toEqual([]);
    expect(await lookupCode(stranger, co, "LS000001", null)).toBeNull();
    await expect(recordMove(stranger, co, { itemId: vanilla, kind: "received", qty: 1 })).rejects.toThrow();
  });
});

const fakeMoney = (): SquareApi => ({
  authorizeUrl: () => "", async exchange() { return { access: "tok", refresh: "r", expiresAt: "2099-01-01T00:00:00Z", merchantId: "M1" }; },
  async refresh() { return { access: "tok", refresh: "r", expiresAt: "2099-01-01T00:00:00Z" }; }, async revoke() {},
  async merchant() { return { id: "M1", name: "Cones", currency: "USD" }; }, async locations() { return [{ id: "SQ-WALNUT", name: "Walnut" }]; },
  async payments() { return []; }, async refunds() { return []; }, async payouts() { return []; }, async payoutEntries() { return []; },
});

describe("Square sales take stock off", () => {
  let conn: string, cones: string, scoop: string, redBull: string;
  const catalog: SquareCatalogEntry[] = [
    { id: "V-CONE", kind: "variation", name: "Ice cream cone", option: "Single", sku: null, upc: null, priceCents: null },
    { id: "V-CAN", kind: "variation", name: "Red Bull", option: null, sku: "611269991000", upc: null, priceCents: 350 },
    { id: "MOD-RB", kind: "modifier", name: "Add Red Bull", option: "Loaded tea extras", sku: null, upc: null, priceCents: null },
  ];
  let orders: SquareOrder[] = [];
  let fail: Error | null = null;
  const api: SquareStockApi = {
    async refresh() { return { access: "tok", refresh: "r", expiresAt: "2099-01-01T00:00:00Z" }; },
    async locations() { return [{ id: "SQ-WALNUT", name: "Walnut" }]; },
    async catalog() { if (fail) throw fail; return catalog; },
    async orders(_t, _l, begin, end) { if (fail) throw fail; return orders.filter((o) => (o.closed_at ?? "") >= begin && (o.closed_at ?? "") < end); },
  };
  const later = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

  beforeAll(async () => {
    conn = await connectSquare(base, db, co, "c", { startDate: "2026-12-01", target: "new", connectionId: null }, fakeMoney());
    await base.query(`update bank_connections set location_map = $2 where id = $1`, [conn, JSON.stringify({ "SQ-WALNUT": walnut })]);
    cones = await createStockItem(db, co, { name: "Cake cones", unit: "cone", barcode: "072945601222", startQty: 100, locationId: walnut });
    scoop = await createStockItem(db, co, { name: "Chocolate ice cream", unit: "tub", madeHere: true, startQty: 3, locationId: walnut });
    redBull = (await listStock(db, co)).find((i) => i.name === "Red Bull 8.4 oz")!.id;
  });

  it("lists Square's items and add-ons, and points out one whose code is already a stock barcode", async () => {
    expect(await refreshSquareCatalog(base, conn, api)).toEqual({ entries: 3 });
    const s = await stockSquareState(db, co);
    expect(s.items.map((i) => i.object_id)).toEqual(["V-CONE", "V-CAN", "MOD-RB"]);
    expect(s.items.find((i) => i.object_id === "V-CAN")?.match?.id).toBe(redBull);
  });

  it("takes each sale off at its shop, add-ons too, and puts refunds back, once", async () => {
    await setSquareLinks(db, co, { connectionId: conn, objectId: "V-CONE", links: [{ stockItemId: cones, perSale: 1 }, { stockItemId: scoop, perSale: 0.05 }] });
    await setSquareLinks(db, co, { connectionId: conn, objectId: "MOD-RB", links: [{ stockItemId: redBull, perSale: 1 }] });
    const before = { cones: (await total(cones)).on_hand, scoop: (await total(scoop)).on_hand, rb: (await total(redBull)).on_hand };
    orders = [
      { id: "O-OLD", location_id: "SQ-WALNUT", closed_at: "2020-01-01T00:00:00Z", line_items: [{ uid: "a", catalog_object_id: "V-CONE", quantity: "9" }] },
      { id: "O1", location_id: "SQ-WALNUT", closed_at: later(1), line_items: [
        { uid: "a", catalog_object_id: "V-CONE", name: "Ice cream cone", quantity: "4" },
        { uid: "b", catalog_object_id: "V-TEA", name: "Loaded tea", quantity: "2", modifiers: [{ uid: "m", catalog_object_id: "MOD-RB", name: "Add Red Bull" }] },
      ] },
      { id: "O2", location_id: "SQ-WALNUT", closed_at: later(2), returns: [{ return_line_items: [{ uid: "r", catalog_object_id: "V-CONE", name: "Ice cream cone", quantity: "1" }] }] },
    ];
    expect(await syncSquareStock(base, conn, api, new Date(later(5)))).toEqual({ moves: 5, orders: 2 });
    expect((await total(cones)).on_hand).toBe(before.cones - 3);
    expect((await total(scoop)).on_hand).toBeCloseTo(before.scoop - 0.15, 3);
    expect((await total(redBull)).on_hand).toBe(before.rb - 2);
    expect((await total(cones)).by_location).toEqual([{ location_id: walnut, qty: before.cones - 3 }]);
    expect(await syncSquareStock(base, conn, api, new Date(later(6)))).toEqual({ moves: 0, orders: 2 });
    expect((await stockHistory(db, co, redBull))[0]).toMatchObject({ kind: "sold", source: "square", note: "Square sale: Loaded tea · Add Red Bull" });
    await expect(undoMove(db, co, (await stockHistory(db, co, redBull))[0].id)).rejects.toThrow(/can’t be undone/);
  });

  it("asks for a new sign-in when the connection predates item access, and leaves the money feed alone", async () => {
    fail = new SquareError("INSUFFICIENT_SCOPES", "no", 403);
    expect(await syncSquareStock(base, conn, api)).toEqual({ skipped: "needs_scopes" });
    const c = (await base.query<{ status: string; orders_error: string }>(`select status, orders_error from bank_connections where id = $1`, [conn])).rows[0];
    expect(c).toEqual({ status: "ok", orders_error: "scopes" });
    expect((await stockSquareState(db, co)).connections[0].orders_error).toBe("scopes");
    fail = null;
    // signing in again clears it straight away, before anything is read
    await connectSquare(base, db, co, "again", { startDate: "2026-12-01", target: "new", connectionId: conn }, fakeMoney());
    expect((await stockSquareState(db, co)).connections[0].orders_error).toBeNull();
    expect(await syncAllSquareStock(base, { companyId: co, api, now: new Date(later(7)) })).toEqual({ moves: 0, failures: 0 });
  });

  it("counts a line once per link, rounding to a thousandth", () => {
    const m = orderMoves({ id: "X", closed_at: "2030-01-01T00:00:00Z", line_items: [{ catalog_object_id: "A", quantity: "3" }] }, new Map([["A", [{ stockItemId: "s", perSale: 0.333, since: "2029-01-01" }]]]));
    expect(m).toEqual([{ ref: "square:X:0:s", stockItemId: "s", qty: -0.999, note: "Square sale: item" }]);
  });
});
