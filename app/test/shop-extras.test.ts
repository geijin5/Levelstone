import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { createStockItem } from "@/lib/services/stock";
import { cardsFromStock, deleteRecipe, getRecipe, listRecipes, saveRecipe, setRecipeActive, setRecipePhoto, recipePhoto } from "@/lib/services/recipes";
import { addStarterTraining, myTraining, removeTrainingItem, saveTrainingItem, signOffTraining, tickTraining, trainees, trainingItems } from "@/lib/services/training";
import { addPlan, copyLastYear, orderBy, plans, removePlan } from "@/lib/services/flavor-plans";
import { clearFeature, menuSettings, publicMenu, saveMenu, setFeature } from "@/lib/services/stock-menu";
import { bookedDates, publicForm, saveBookedSettings, submitRequest, turnOnForm, formSettings } from "@/lib/services/catering-requests";
import { saveOrder } from "@/lib/services/catering";
import { saveCustomer } from "@/lib/services/sales";

let base: BaseDb, owner: Db, staff: Db, me: string, staffId: string, co: string, walnut: string, park: string;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89]);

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

describe("recipe cards", () => {
  it("saves a card with its allergens; staff read it but can't change it", async () => {
    const id = await saveRecipe(owner, co, null, { name: "Blue Lagoon", category: "Loaded teas", size: "24 oz", ingredients: "1 scoop Lift Off\n2 pumps blue raspberry", steps: "Ice\nSyrups\nWater", allergens: ["caffeine", "caffeine"], mayContain: ["milk", "caffeine"] });
    const r = (await getRecipe(staff, co, id))!;
    expect(r).toMatchObject({ name: "Blue Lagoon", category: "Loaded teas", allergens: ["caffeine"], may_contain: ["milk"] });
    await expect(saveRecipe(owner, co, null, { name: "Blue Lagoon" })).rejects.toThrow(/already a card/);
    await expect(saveRecipe(owner, co, null, { name: "Odd", allergens: ["glitter" as never] })).rejects.toThrow();
    await expect(saveRecipe(staff, co, null, { name: "Staff special" })).rejects.toThrow();
    await saveRecipe(staff, co, id, { name: "Renamed" }).catch(() => {});
    expect((await getRecipe(owner, co, id))!.name).toBe("Blue Lagoon");
  });

  it("makes flavor cards from Stock once; hides cards off the menu from the counter list", async () => {
    await createStockItem(owner, co, { name: "Peach", unit: "tub", madeHere: true });
    await createStockItem(owner, co, { name: "Red Bull", unit: "can" });
    expect(await cardsFromStock(owner, co)).toBe(1);
    expect(await cardsFromStock(owner, co)).toBe(0);
    const peach = (await listRecipes(owner, co)).find((r) => r.name === "Peach")!;
    expect(peach.category).toBe("Ice cream flavors");
    await setRecipeActive(owner, co, peach.id, false);
    expect((await listRecipes(staff, co)).map((r) => r.name)).toEqual(["Blue Lagoon"]);
    expect((await listRecipes(owner, co, { all: true })).length).toBe(2);
  });

  it("keeps a photo, and refuses anything that isn't one", async () => {
    const id = (await listRecipes(owner, co))[0].id;
    await expect(setRecipePhoto(owner, co, id, new TextEncoder().encode("not a picture"), "x.txt")).rejects.toThrow(/JPEG, PNG or WebP/);
    await setRecipePhoto(owner, co, id, PNG, "p.png");
    expect((await recipePhoto(staff, co, id))?.mime).toBe("image/png");
    expect((await getRecipe(owner, co, id))!.has_photo).toBe(true);
    await deleteRecipe(owner, co, id);
    expect(await getRecipe(owner, co, id)).toBeNull();
  });
});

describe("training", () => {
  it("each person ticks their own list; the owner sees progress and signs off", async () => {
    expect(await addStarterTraining(owner, co)).toBeGreaterThan(10);
    expect(await addStarterTraining(owner, co)).toBe(0);
    const extra = await saveTrainingItem(owner, co, null, { section: "Day one", text: "Where the mop lives" });
    const items = await trainingItems(staff, co);
    expect(items.find((i) => i.id === extra)!.position).toBeLessThan(items.find((i) => i.section === "Allergies")!.position);
    await expect(saveTrainingItem(staff, co, null, { text: "Free cones for me" })).rejects.toThrow();

    await tickTraining(staff, co, staffId, items[0].id, true);
    await tickTraining(staff, co, staffId, items[1].id, true);
    await tickTraining(staff, co, staffId, items[1].id, false);
    // staff can't tick for someone else
    await expect(tickTraining(staff, co, me, items[2].id, true)).rejects.toThrow();
    expect((await myTraining(staff, co, staffId)).filter((i) => i.done_at).length).toBe(1);

    const t = await trainees(owner, co);
    expect(t.people.find((p) => p.email === "counter@example.test")).toMatchObject({ done: 1, signed_off: 0 });
    expect(await signOffTraining(owner, co, me, staffId)).toBe(1);
    await expect(tickTraining(staff, co, staffId, items[0].id, false)).rejects.toThrow(/signed this off/);
    // a removed job stops counting
    await removeTrainingItem(owner, co, items[0].id);
    expect((await trainees(owner, co)).people.find((p) => p.email === "counter@example.test")!.done).toBe(0);
    await expect(trainees(staff, co)).resolves.toMatchObject({ people: [] });
  });
});

describe("flavor planner", () => {
  it("plans flavors by month and shop, links Stock by name, and copies last year", async () => {
    await addPlan(owner, co, { month: "2026-06", name: "Peach", locationId: walnut });
    await addPlan(owner, co, { month: "2026-06-15", name: "Mango" });
    await expect(addPlan(owner, co, { month: "2026-06", name: "peach", locationId: walnut })).rejects.toThrow(/already planned/);
    await addPlan(owner, co, { month: "2026-06", name: "Peach", locationId: park });
    const june = await plans(owner, co, "2026-06-01", "2026-06-01");
    expect(june.map((p) => [p.name, p.location, p.stock_name])).toEqual([["Mango", null, null], ["Peach", "Park", "Peach"], ["Peach", "Walnut", "Peach"]]);
    expect(orderBy("2026-06-01")).toBe("2026-05-18");
    expect(await copyLastYear(owner, co, "2027-06-01")).toBe(3);
    expect(await copyLastYear(owner, co, "2027-06-01")).toBe(0);
    await removePlan(owner, co, june[0].id);
    expect((await plans(owner, co, "2026-06-01", "2026-06-01")).length).toBe(2);
    await expect(addPlan(staff, co, { month: "2026-07", name: "Lemon" })).rejects.toThrow();
  });
});

describe("flavor of the week", () => {
  it("shows on the website menu until its last day", async () => {
    await expect(setFeature(owner, co, { name: "Peach", until: "2020-01-01" }, "2026-06-01")).rejects.toThrow(/later day/);
    await setFeature(owner, co, { name: "Peach Cobbler", note: "With graham crumble", until: "2999-01-01" }, "2026-06-01");
    const s = await menuSettings(owner, co);
    expect(s.feature).toEqual({ name: "Peach Cobbler", note: "With graham crumble", until: "2999-01-01" });
    expect([s.enabled, s.token]).toEqual([false, null]);
    await saveMenu(owner, co, { enabled: true });
    expect((await publicMenu(base, (await menuSettings(owner, co)).token!))!.feature).toEqual({ name: "Peach Cobbler", note: "With graham crumble", until: "2999-01-01" });
    await base.query(`update stock_menus set feature_until = '2020-01-01' where company_id = $1`, [co]);
    expect((await publicMenu(base, (await menuSettings(owner, co)).token!))!.feature).toBeNull();
    await clearFeature(owner, co);
    expect((await menuSettings(owner, co)).feature).toBeNull();
  });
});

describe("booked dates on the catering form", () => {
  it("shows full days (dates only) and refuses requests for them", async () => {
    await turnOnForm(owner, co);
    const token = (await formSettings(owner, co))!.token;
    const f0 = (await publicForm(base, token))!;
    const day = `${Number(f0.today.slice(0, 4)) + 1}-03-14`, other = `${Number(f0.today.slice(0, 4)) + 1}-03-15`;
    const pat = await saveCustomer(owner, co, null, { displayName: "Pat" });
    await saveOrder(owner, co, me, null, { customerId: pat, title: "Party", eventDate: day, lines: [] });
    const cancelled = await saveOrder(owner, co, me, null, { customerId: pat, title: "Off", eventDate: other, lines: [] });
    await owner.query(`update catering_orders set status = 'cancelled' where id = $1`, [cancelled]);
    expect((await publicForm(base, token))!.booked).toEqual([day]);
    await expect(submitRequest(base, { token, name: "Sam", phone: "555-0100", eventDate: day }, "10.1.1.1")).rejects.toThrow(/booked that day/);
    await submitRequest(base, { token, name: "Sam", phone: "555-0100", eventDate: other }, "10.1.1.1");
    // two a day: not full any more
    await saveBookedSettings(owner, co, 2, true);
    expect(await bookedDates(owner, co, f0.today, 2)).toEqual([]);
    // hidden: no dates leave, and requests aren't refused
    await saveBookedSettings(owner, co, 1, false);
    expect((await publicForm(base, token))!.booked).toEqual([]);
    await submitRequest(base, { token, name: "Lee", phone: "555-0101", eventDate: day }, "10.1.1.2");
  });
});
