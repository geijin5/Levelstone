import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { addNote, deleteNote, nameFromEmail, openNotes, setNoteDone } from "@/lib/services/shift-notes";
import { saveRecipe } from "@/lib/services/recipes";
import { recipeCost, saveRecipeCost, setRecipePrice, suggestPrice } from "@/lib/services/recipe-costs";

const mail = captureTransport();
let base: BaseDb, owner: Db, staff: Db, other: Db, me: string, staffId: string, co: string, walnut: string, park: string;

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  owner = asUser(base, me);
  co = await createCompany(owner, { name: "Cones & Tea", timezone: "America/Chicago" });
  staffId = await makeUser(base, "dana.smith@example.test");
  staff = asUser(base, staffId);
  await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'staff')`, [co, staffId]);
  const stranger = await makeUser(base, "stranger@example.test");
  other = asUser(base, stranger);
  await createCompany(other, { name: "Elsewhere", timezone: "America/Chicago" });
  walnut = await saveLocation(owner, co, null, { name: "Walnut" });
  park = await saveLocation(owner, co, null, { name: "Park" });
});

describe("shift notes", () => {
  it("staff leave notes for the next shift; each shop sees its own and the every-shop ones", async () => {
    expect(nameFromEmail("dana.smith@example.test")).toBe("Dana Smith");
    const a = await addNote(staff, co, { id: staffId, email: "dana.smith@example.test" }, { body: "Out of mango", locationId: walnut });
    await addNote(owner, co, { id: me, email: "owner@example.test" }, { body: "Delivery Friday at 9", locationId: "" });
    await addNote(owner, co, { id: me, email: "owner@example.test" }, { body: "Park freezer 2 is noisy", locationId: park });
    const atWalnut = await openNotes(staff, co, staffId, { locationId: walnut });
    expect(atWalnut.map((n) => n.body).sort()).toEqual(["Delivery Friday at 9", "Out of mango"]);
    expect(atWalnut.find((n) => n.id === a)).toMatchObject({ author: "Dana Smith", location: "Walnut", mine: true });
    expect((await openNotes(owner, co, me)).length).toBe(3);

    // done notes drop off, but show for a day on request; undo brings them back
    await setNoteDone(staff, co, staffId, a, true);
    expect((await openNotes(staff, co, staffId, { locationId: walnut })).map((n) => n.body)).toEqual(["Delivery Friday at 9"]);
    expect((await openNotes(staff, co, staffId, { locationId: walnut, recentDone: true })).find((n) => n.id === a)?.done_at).toBeTruthy();
    await setNoteDone(staff, co, staffId, a, false);
    expect((await openNotes(staff, co, staffId, { locationId: walnut })).length).toBe(2);
  });

  it("staff delete only their own notes; other companies see nothing", async () => {
    const mine = (await openNotes(owner, co, me)).find((n) => n.body === "Delivery Friday at 9")!;
    await expect(deleteNote(staff, co, mine.id)).rejects.toThrow(/only your own/);
    await deleteNote(owner, co, mine.id);
    const theirs = (await openNotes(staff, co, staffId)).find((n) => n.body === "Out of mango")!;
    await deleteNote(staff, co, theirs.id);
    expect((await openNotes(other, co, me)).length).toBe(0);
    await expect(addNote(staff, co, { id: staffId, email: "dana.smith@example.test" }, { body: "  " })).rejects.toThrow(/Write the note/);
    await expect(addNote(other, co, { id: me, email: "x@example.test" }, { body: "hi" })).rejects.toThrow();
  });
});

describe("menu price suggestions", () => {
  it("prices to keep a margin, rounded the way menus are", async () => {
    expect(suggestPrice(150, 0.7, "25")).toBe(500);     // $1.50 needs $5.00
    expect(suggestPrice(160, 0.7, "25")).toBe(550);     // $5.33 up to $5.50
    expect(suggestPrice(160, 0.7, "5")).toBe(535);
    expect(suggestPrice(160, 0.7, "100")).toBe(600);
    expect(suggestPrice(160, 0.7, "99")).toBe(549);
    expect(suggestPrice(170, 0.7, "99")).toBe(599);     // $5.67 up to $5.99
    expect(suggestPrice(150, 0.7, "99")).toBe(549);     // exactly $5.00 still ends in 9
  });

  it("sets just a card's price, and only owners and managers may", async () => {
    const id = await saveRecipe(owner, co, null, { name: "Mango tea" });
    await saveRecipeCost(owner, co, id, { price: "4.00", lines: [{ name: "Cup", qty: "1", unitCost: "1.60" }] });
    await setRecipePrice(owner, co, id, 550);
    expect(await recipeCost(owner, co, id)).toMatchObject({ price_cents: 550, cost_cents: 160 });
    await expect(setRecipePrice(owner, co, id, -1)).rejects.toThrow(/doesn’t look right/);
    await expect(setRecipePrice(staff, co, id, 100)).rejects.toThrow();
  });
});
