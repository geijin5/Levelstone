import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { addNote, deleteNote, nameFromEmail, openNotes, setNoteDone } from "@/lib/services/shift-notes";
import { joinRewards, rewardsProgram, turnOnRewards } from "@/lib/services/rewards";
import { rewardsInsights, sendMissYou } from "@/lib/services/rewards-insights";
import { lookupCard } from "@/lib/services/rewards-lookup";
import { saveRecipe } from "@/lib/services/recipes";
import { recipeCost, saveRecipeCost, setRecipePrice, suggestPrice } from "@/lib/services/recipe-costs";

const mail = captureTransport();
let base: BaseDb, owner: Db, staff: Db, other: Db, me: string, staffId: string, co: string, walnut: string, park: string, token: string;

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
  await turnOnRewards(owner, co);
  token = (await rewardsProgram(owner, co))!.token;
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

describe("rewards insights and we-miss-you", () => {
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    for (const [name, email] of [["Ava Reg", "ava@example.test"], ["Ben Gone", "ben@example.test"], ["Cy Quiet", "cy@example.test"], ["Di Stopped", "di@example.test"]] as const)
      await joinRewards(base, { token, name, email }, "10.1.0.1", { transport: mail, backoffMs: [0, 0] });
    for (const r of (await base.query<{ id: string; email: string }>(`select id, email from rewards_members where company_id = $1`, [co])).rows) ids[r.email] = r.id;
    // Ava: in 3 days this month. Ben: last in 90 days ago. Cy: joined 70 days ago, never back. Di: gone, but stopped emails
    for (const d of [1, 3, 8]) await base.query(`insert into rewards_events (company_id, member_id, kind, qty, created_at) values ($1,$2,'punch',1, now() - make_interval(days => $3))`, [co, ids["ava@example.test"], d]);
    await base.query(`update rewards_members set last_visit_at = now() - interval '1 day' where id = $1`, [ids["ava@example.test"]]);
    await base.query(`insert into rewards_events (company_id, member_id, kind, qty, created_at) values ($1,$2,'punch',1, now() - interval '90 days')`, [co, ids["ben@example.test"]]);
    await base.query(`update rewards_members set last_visit_at = now() - interval '90 days', created_at = now() - interval '120 days' where id = $1`, [ids["ben@example.test"]]);
    await base.query(`update rewards_members set created_at = now() - interval '70 days' where id = any($1::uuid[])`, [[ids["cy@example.test"], ids["di@example.test"]]]);
    await base.query(`update rewards_members set emails_ok = false where id = $1`, [ids["di@example.test"]]);
  });

  it("counts who came in and came back, the regulars, and who's lapsed", async () => {
    const s = await rewardsInsights(owner, co);
    expect(s).toMatchObject({ members: 4, active_30: 1, returning_30: 1, visits_30: 3 });
    expect(s.top[0]).toMatchObject({ name: "Ava Reg", visits: 3 });
    expect(s.lapsed.map((m) => m.name).sort()).toEqual(["Ben Gone", "Cy Quiet", "Di Stopped"]);
    expect(s.lapsed_emailable).toBe(2);
  });

  it("emails the offer once a month, never to members who stopped emails or who've been in", async () => {
    const before = mail.sent.length;
    const r = await sendMissYou(owner, base, co, "2026-12-28", { offer: "a free topping", until: "2027-01-10", memberIds: [ids["ben@example.test"], ids["cy@example.test"], ids["di@example.test"], ids["ava@example.test"]] }, { transport: mail, backoffMs: [0, 0] });
    expect(r).toEqual({ sent: 2, skipped: 2 });
    const got = mail.sent.slice(before);
    expect(got.map((m) => m.to).flat().sort()).toEqual(["ben@example.test", "cy@example.test"]);
    expect(got[0].subject).toBe("We miss you at Cones & Tea");
    expect(got[0].text).toContain("a free topping, through Sunday, January 10");
    expect(got[0].text).toMatch(/\/card\/[\w-]+/);
    // again: nobody, it's been less than a month
    expect(await sendMissYou(owner, base, co, "2026-12-28", { offer: "a free topping", until: "2027-01-10", memberIds: [ids["ben@example.test"]] }, { transport: mail, backoffMs: [0, 0] })).toEqual({ sent: 0, skipped: 1 });
    await expect(sendMissYou(owner, base, co, "2026-12-28", { offer: "x", until: "2027-01-10", memberIds: [ids["ben@example.test"]] })).rejects.toThrow(/Say what they get/);
    await expect(sendMissYou(owner, base, co, "2026-12-28", { offer: "a cone", until: "2026-12-01", memberIds: [ids["ben@example.test"]] })).rejects.toThrow(/from today on/);
    // another company can't pick these members
    expect(await sendMissYou(other, base, co, "2026-12-28", { offer: "a free cone", until: "2027-01-10", memberIds: [ids["cy@example.test"]] }, { transport: mail })).toMatchObject({ sent: 0 });
  });
});

describe("check your punches", () => {
  it("emails the card to its member by phone or email, and answers the same for anyone else", async () => {
    await joinRewards(base, { token, name: "Eve Phone", email: "eve@example.test", phone: "(555) 444-1212" }, "10.2.0.1", { transport: mail, backoffMs: [0, 0] });
    const before = mail.sent.length;
    expect(await lookupCard(base, { token, contact: "555-444-1212" }, "10.3.0.1", { transport: mail, backoffMs: [0, 0] })).toEqual({ status: "sent" });
    expect(await lookupCard(base, { token, contact: "EVE@example.test" }, "10.3.0.1", { transport: mail, backoffMs: [0, 0] })).toEqual({ status: "sent" });
    expect(await lookupCard(base, { token, contact: "nobody@example.test" }, "10.3.0.1", { transport: mail, backoffMs: [0, 0] })).toEqual({ status: "sent" });
    const got = mail.sent.slice(before);
    expect(got.map((m) => m.to).flat()).toEqual(["eve@example.test", "eve@example.test"]);
    expect(await lookupCard(base, { token, contact: "eve@example.test", website: "spam" }, "10.3.0.1", { transport: mail })).toEqual({ status: "ignored" });
    await expect(lookupCard(base, { token, contact: "12" }, "10.3.0.1")).rejects.toThrow(/mobile number or email/);
    await expect(lookupCard(base, { token: "nope", contact: "eve@example.test" }, "10.3.0.1")).rejects.toThrow(/isn’t taking look-ups/);
  });

  it("limits one network's look-ups", async () => {
    let err: Error | null = null;
    for (let i = 0; i < 12 && !err; i++) await lookupCard(base, { token, contact: `x${i}@example.test` }, "10.9.9.9").catch((e: Error) => { err = e; });
    expect(err).not.toBeNull();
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
