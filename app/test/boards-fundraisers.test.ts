import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { createStockItem } from "@/lib/services/stock";
import { setMenuItem } from "@/lib/services/stock-menu";
import { addBoard, listBoards, newBoardLink, publicBoard, removeBoard, updateBoard } from "@/lib/services/menu-boards";
import { fundraiserTotals, fundraisersOn, getFundraiser, listFundraisers, removeFundraiser, saveFundraiser, setPaid } from "@/lib/services/fundraisers";
import { labelCards, saveLabelIngredients, saveRecipe } from "@/lib/services/recipes";
import { pintLabelSvg, wrap } from "@/lib/stock/pint-label";

let base: BaseDb, owner: Db, staff: Db, other: Db, me: string, co: string, walnut: string, park: string;

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  owner = asUser(base, me);
  co = await createCompany(owner, { name: "Cones & Tea", timezone: "America/Denver" });
  const staffId = await makeUser(base, "staff@example.test");
  staff = asUser(base, staffId);
  await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'staff')`, [co, staffId]);
  other = asUser(base, await makeUser(base, "stranger@example.test"));
  await createCompany(other, { name: "Elsewhere", timezone: "America/Chicago" });
  walnut = await saveLocation(owner, co, null, { name: "Walnut" });
  park = await saveLocation(owner, co, null, { name: "Park" });
});

describe("TV menu boards", () => {
  it("shows the menu items that shop has, hides or crosses out the rest, and stops on a new link", async () => {
    const mango = await createStockItem(owner, co, { name: "Mango tub", unit: "tub", startQty: 2, locationId: walnut });
    const ube = await createStockItem(owner, co, { name: "Ube tub", unit: "tub", startQty: 1, locationId: park });
    await createStockItem(owner, co, { name: "Cones", unit: "box", startQty: 9, locationId: walnut });   // not on the menu
    await setMenuItem(owner, co, mango, { onMenu: true, menuName: "Mango", menuGroup: "Ice cream" });
    await setMenuItem(owner, co, ube, { onMenu: true, menuName: "Ube", menuGroup: "Ice cream" });

    const id = await addBoard(owner, co, { name: "Walnut TV", locationId: walnut });
    let b = (await listBoards(owner, co))[0];
    expect(b).toMatchObject({ id, name: "Walnut TV", location: "Walnut", sold_out: "hide", enabled: true });
    let shown = await publicBoard(base, b.token);
    expect(shown).toMatchObject({ business: "Cones & Tea", shop: "Walnut", groups: [{ name: "Ice cream", items: [{ name: "Mango", available: true }] }] });

    await updateBoard(owner, co, id, { name: "Walnut TV", locationId: walnut, soldOut: "cross", enabled: true });
    shown = await publicBoard(base, b.token);
    expect(shown!.groups[0].items).toEqual([{ name: "Mango", available: true }, { name: "Ube", available: false }]);

    // every shop's stock together
    const all = await addBoard(owner, co, { name: "Office", locationId: "" });
    expect((await publicBoard(base, (await listBoards(owner, co)).find((x) => x.id === all)!.token))!.groups[0].items.every((i) => i.available)).toBe(true);

    await newBoardLink(owner, co, id);
    expect(await publicBoard(base, b.token)).toBeNull();
    b = (await listBoards(owner, co)).find((x) => x.id === id)!;
    await updateBoard(owner, co, id, { name: "Walnut TV", locationId: walnut, soldOut: "cross", enabled: false });
    expect(await publicBoard(base, b.token)).toBeNull();
    expect(await publicBoard(base, "short")).toBeNull();

    // another business can't see or change them, and staff can't change them
    expect(await listBoards(other, co)).toEqual([]);
    await expect(addBoard(staff, co, { name: "Mine", locationId: walnut })).rejects.toThrow();
    await expect(addBoard(owner, co, { name: "x", locationId: (await base.query<{ id: string }>(`select id from locations where company_id <> $1 limit 1`, [co])).rows[0]?.id ?? "00000000-0000-4000-8000-000000000000" })).rejects.toThrow(/Choose a shop/);
    await removeBoard(owner, co, all);
    expect((await listBoards(owner, co)).length).toBe(1);
  });
});

describe("fundraisers", () => {
  it("adds up the window's Square sales at that shop, in the business's time zone, and the share to give", async () => {
    const conn = (await base.query<{ id: string }>(`insert into bank_connections (company_id, provider, institution_name, external_item_id) values ($1,'square','Square','m-1') returning id`, [co])).rows[0].id;
    const sale = (ref: string, order: string, at: string, cents: number, loc: string) => base.query(
      `insert into square_sales (company_id, connection_id, ref, order_id, location_id, closed_at, kind, name, qty, gross_cents) values ($1,$2,$3,$4,$5,$6,'item','Cone',1,$7)`, [co, conn, ref, order, loc, at, cents]);
    // Denver is UTC-7 in winter: 5 pm to 8 pm on Jan 15 is 00:00 to 03:00 UTC on Jan 16
    await sale("a", "o1", "2027-01-16T00:30:00Z", 1000, walnut);
    await sale("b", "o1", "2027-01-16T00:30:00Z", 500, walnut);    // same order, second line
    await sale("c", "o2", "2027-01-16T02:59:00Z", 2000, walnut);
    await sale("d", "o3", "2027-01-16T03:00:00Z", 9900, walnut);   // just after it ends
    await sale("e", "o4", "2027-01-15T23:59:00Z", 9900, walnut);   // just before
    await sale("f", "o5", "2027-01-16T01:00:00Z", 4000, park);     // the other shop
    await sale("g", "o6", "2027-01-16T01:30:00Z", -500, walnut);   // a refund

    const id = await saveFundraiser(owner, co, null, { name: "Lincoln PTA", locationId: walnut, eventDate: "2027-01-15", startTime: "17:00", endTime: "20:00", percent: 20, contact: "Jen" });
    let t = (await fundraiserTotals(owner, co, [id])).get(id)!;
    expect(t).toMatchObject({ sales_cents: 3000, orders: 3, give_cents: 600 });

    // both shops
    await saveFundraiser(owner, co, id, { name: "Lincoln PTA", locationId: "", eventDate: "2027-01-15", startTime: "17:00", endTime: "20:00", percent: 12.5 });
    t = (await fundraiserTotals(owner, co, [id])).get(id)!;
    expect(t).toMatchObject({ sales_cents: 7000, give_cents: 875 });
    expect(await getFundraiser(owner, co, id)).toMatchObject({ location_id: null, percent: 12.5, start_time: "17:00", end_time: "20:00", contact: null });

    await setPaid(owner, co, id, { on: "2027-01-20", note: "Check #1042" });
    expect((await listFundraisers(owner, co))[0]).toMatchObject({ paid_on: "2027-01-20", paid_note: "Check #1042" });
    await setPaid(owner, co, id, null);
    expect((await getFundraiser(owner, co, id))!.paid_on).toBeNull();

    // staff see the day's fundraiser, but can't add or change one
    expect((await fundraisersOn(staff, co, "2027-01-15")).map((f) => f.name)).toEqual(["Lincoln PTA"]);
    await expect(saveFundraiser(staff, co, null, { name: "x", eventDate: "2027-01-15", startTime: "17:00", endTime: "18:00", percent: 10 })).rejects.toThrow();
    expect(await listFundraisers(other, co)).toEqual([]);

    await expect(saveFundraiser(owner, co, null, { name: "Bad", eventDate: "2027-01-15", startTime: "20:00", endTime: "17:00", percent: 10 })).rejects.toThrow(/End after it starts/);
    await expect(saveFundraiser(owner, co, null, { name: "Bad", eventDate: "2027-01-15", startTime: "17:00", endTime: "18:00", percent: 0 })).rejects.toThrow(/share/);
    await removeFundraiser(owner, co, id);
    expect(await listFundraisers(owner, co)).toEqual([]);
  });
});

describe("take-home labels", () => {
  it("keeps the label ingredients on the card, with the stock item's use-by days", async () => {
    const tub = await createStockItem(owner, co, { name: "Peach tub", unit: "tub", startQty: 1, locationId: walnut, shelfDays: 30 });
    const id = await saveRecipe(owner, co, null, { name: "Peach", category: "Ice cream", allergens: ["milk", "eggs"], mayContain: ["peanuts"] });
    await owner.query(`update recipes set stock_item_id = $2 where id = $1`, [id, tub]);
    await saveLabelIngredients(owner, co, id, "  Cream,   milk, sugar,\n peaches  ");
    expect((await labelCards(owner, co)).find((c) => c.id === id)).toMatchObject({ label_ingredients: "Cream, milk, sugar, peaches", shelf_days: 30, allergens: ["milk", "eggs"] });
    await expect(saveLabelIngredients(staff, co, id, "x")).rejects.toThrow();
    await expect(saveLabelIngredients(owner, co, id, "x".repeat(1001))).rejects.toThrow(/1,000/);
  });

  it("draws everything the label needs, escaped, and shrinks long lists to fit", () => {
    expect(wrap("Cream, milk, sugar", 10)).toEqual(["Cream,", "milk,", "sugar"]);
    expect(wrap("supercalifragilistic", 8)).toEqual(["supercal", "ifragili", "stic"]);
    const spec = { name: "Peach <Cobbler>", size: "1 pint (16 fl oz) 473 mL", ingredients: "Cream, milk, sugar, peaches", contains: ["Milk", "Egg"], mayContain: ["Peanuts"], made: "01/15", useBy: "02/14", keep: "Keep frozen", maker: "Made by Cones & Tea, Anaconda, MT", w: 76, h: 51 };
    const svg = pintLabelSvg(spec);
    for (const s of ["Peach &lt;Cobbler&gt;", "Ingredients: Cream, milk, sugar, peaches", "Contains: Milk, Egg.", "May contain: Peanuts.", "Made 01/15 · Best by 02/14", "Keep frozen", "Cones &amp; Tea"]) expect(svg).toContain(s);
    // a long list on a small label: every line still lands inside it
    const long = pintLabelSvg({ ...spec, ingredients: "Cream, milk, sugar, ".repeat(25), w: 50, h: 30 });
    const ys = [...long.matchAll(/ y="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(Math.max(...ys)).toBeLessThanOrEqual(30);
  });
});
