import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { createStockItem, setUnitCost } from "@/lib/services/stock";
import { saveCustomer, saveItem } from "@/lib/services/sales";
import { createInvoice } from "@/lib/services/transactions";
import { saveRecipe } from "@/lib/services/recipes";
import { parseQty, recipeCost, recipeCosts, saveRecipeCost } from "@/lib/services/recipe-costs";
import { saveOrder, getOrder } from "@/lib/services/catering";
import { runCateringReminders, clock } from "@/lib/services/catering-reminders";
import { runBreakEvenAlerts } from "@/lib/services/break-even-alerts";
import { saveAlertPrefs } from "@/lib/services/alerts";
import { saveFixedCost, savePlanSettings, moneyPlan } from "@/lib/services/money-plans";
import { staffMayOpen } from "@/lib/auth/staff-pages";

const mail = captureTransport();
let base: BaseDb, owner: Db, staff: Db, me: string, staffId: string, co: string, walnut: string, tub: string, pat: string;
const pushes: { title: string; body: string }[] = [];
const push = async (_s: unknown, m: { title: string; body: string }) => { pushes.push(m); return "ok" as const; };

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  owner = asUser(base, me);
  co = await createCompany(owner, { name: "Cones & Tea", timezone: "America/Chicago" });
  staffId = await makeUser(base, "counter@example.test");
  staff = asUser(base, staffId);
  await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'staff')`, [co, staffId]);
  walnut = await saveLocation(owner, co, null, { name: "Walnut" });
  tub = await createStockItem(owner, co, { name: "Vanilla", unit: "tub", startQty: 2, locationId: walnut });
  pat = await saveCustomer(owner, co, null, { displayName: "Pat Lee", emails: "pat@example.test" });
  // both people hear everything by email
  for (const [db, id] of [[owner, me], [staff, staffId]] as const)
    await saveAlertPrefs(db, co, id, { byEmail: true, byPush: false, soldOut: false, runningLow: false, readings: false, requests: false, catering: true, breakEven: true });
});

describe("recipe costs", () => {
  it("staff can't open the cost pages", () => {
    expect(staffMayOpen("/recipes/costs")).toBe(false);
    expect(staffMayOpen("/recipes/0b5c7a3e-1111-4222-8333-944455556666/cost")).toBe(false);
    expect(staffMayOpen("/recipes/0b5c7a3e-1111-4222-8333-944455556666")).toBe(true);
  });
  it("reads fractions", () => {
    expect([parseQty("1/40"), parseQty("2"), parseQty(".5"), parseQty("0"), parseQty("abc"), parseQty("1/0")]).toEqual([0.025, 2, 0.5, null, null, null]);
  });

  it("adds stock and own lines, and works out the margin; staff can't see or change any of it", async () => {
    await setUnitCost(owner, co, tub, "36.00");
    const id = await saveRecipe(owner, co, null, { name: "Vanilla cone" });
    expect(await recipeCost(owner, co, id)).toMatchObject({ lines: [], cost_cents: 0, complete: false, margin_pct: null });
    await saveRecipeCost(owner, co, id, { price: "4.50", lines: [{ stockItemId: tub, qty: "1/40" }, { name: "Cone", qty: "1", unitCost: "0.15" }, { name: "Napkin", qty: "2", unitCost: "0.01" }] });
    const c = await recipeCost(owner, co, id);
    expect(c.lines.map((l) => [l.name, l.qty, l.unit, l.cost_cents, l.from])).toEqual([["Vanilla", 0.025, "tub", 90, "stock"], ["Cone", 1, null, 15, "own"], ["Napkin", 2, null, 2, "own"]]);
    expect(c).toMatchObject({ price_cents: 450, cost_cents: 107, complete: true, profit_cents: 343, margin_pct: 76.2 });
    // the supplier's price goes up in Stock: the card follows
    await setUnitCost(owner, co, tub, "48.00");
    expect((await recipeCost(owner, co, id)).cost_cents).toBe(137);

    await expect(saveRecipeCost(owner, co, id, { lines: [{ name: "Cup", qty: "lots" }] })).rejects.toThrow(/Line 1: enter how much/);
    await expect(saveRecipeCost(owner, co, id, { price: "free", lines: [] })).rejects.toThrow(/price like/);
    await expect(saveRecipeCost(staff, co, id, { price: "1", lines: [] })).rejects.toThrow();
    expect(await recipeCost(staff, co, id)).toMatchObject({ lines: [], price_cents: null });

    const other = await saveRecipe(owner, co, null, { name: "Mystery shake" });
    await saveRecipeCost(owner, co, other, { lines: [{ name: "Shake base", qty: "1" }] });
    expect((await recipeCosts(owner, co)).map((r) => [r.name, r.complete, r.margin_pct])).toEqual([["Vanilla cone", true, 69.6], ["Mystery shake", false, null]]);
  });
});

describe("catering reminders", () => {
  it("the day before: the team hears what to bring, the customer gets one reminder", async () => {
    expect(clock("14:00")).toBe("2 pm");
    expect(clock("09:30")).toBe("9:30 am");
    const id = await saveOrder(owner, co, me, null, { customerId: pat, locationId: walnut, title: "Library social", eventDate: "2027-07-10", startTime: "14:00", place: "Main Library", guests: 60, lines: [], stock: [{ stockItemId: tub, qty: 3 }] });
    const quiet = await saveOrder(owner, co, me, null, { customerId: pat, title: "No reminder", eventDate: "2027-07-10", lines: [], remindCustomer: false });
    const opts = { transport: mail, push, backoffMs: [0, 0] };
    const before = mail.sent.length;
    // 3am in Chicago on the 8th: two days out
    expect(await runCateringReminders(base, { now: new Date("2027-07-08T08:00:00Z"), ...opts })).toEqual({ team: 0, customers: 0, failures: 0 });
    // the 9th: tomorrow
    expect(await runCateringReminders(base, { now: new Date("2027-07-09T08:00:00Z"), ...opts })).toEqual({ team: 2, customers: 1, failures: 0 });
    const sent = mail.sent.slice(before);
    const teamMail = sent.find((m) => m.subject === "Cones & Tea: Tomorrow: Library social")!;
    expect(teamMail.text).toContain("Pat Lee, 60 guests at 2 pm at Main Library");
    expect(teamMail.text).toContain("Bring 3 tub Vanilla (only 2 at Walnut)");
    const customer = sent.filter((m) => m.to === "pat@example.test");
    expect(customer.map((m) => m.subject)).toEqual(["See you tomorrow: Library social"]);
    expect(customer[0].text).toMatch(/all set for Library social tomorrow, Saturday, July 10 at 2 pm at Main Library/);
    // once only
    expect(await runCateringReminders(base, { now: new Date("2027-07-09T20:00:00Z"), ...opts })).toEqual({ team: 0, customers: 0, failures: 0 });
    expect((await getOrder(owner, co, id))!.customer_reminded_on).toBe("2027-07-09");
    expect((await getOrder(owner, co, quiet))!.customer_reminded_on).toBeNull();
    // moved to another day: it reminds again then
    await saveOrder(owner, co, me, id, { customerId: pat, locationId: walnut, title: "Library social", eventDate: "2027-07-17", startTime: "14:00", lines: [] });
    expect((await getOrder(owner, co, id))!.customer_reminded_on).toBeNull();
    expect(await runCateringReminders(base, { now: new Date("2027-07-16T08:00:00Z"), ...opts })).toMatchObject({ team: 1, customers: 1 });
  });
});

describe("break-even alerts", () => {
  it("tells the owner (not staff) when a shop is too far behind, once a week", async () => {
    await saveFixedCost(owner, co, null, { name: "Rent", monthly: "3100", locationId: walnut });
    await savePlanSettings(owner, co, { variablePct: "0", setAside: "" });
    const opts = { transport: mail, push, backoffMs: [0, 0] };
    // no threshold: nothing
    expect(await runBreakEvenAlerts(base, { now: new Date("2027-03-15T08:00:00Z"), ...opts })).toEqual({ sent: 0, failures: 0 });
    await expect(savePlanSettings(owner, co, { variablePct: "0", alertBehind: "0" })).rejects.toThrow(/above 0/);
    await savePlanSettings(owner, co, { variablePct: "0", alertBehind: "500" });
    expect((await moneyPlan(owner, co, "2027-03-15")).alert_behind_cents).toBe(50000);

    // March: $100 a day. By the 14th, $1,400 needed; $200 sold
    const item = await saveItem(owner, co, null, { itemType: "service", name: "Cones", unitPriceCents: "20000", incomeAccountId: (await owner.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id });
    const inv = await createInvoice(owner, co, { customerId: pat, txnDate: "2027-03-10", dueDate: "2027-03-10", lines: [{ itemId: item, qty: "1", rateCents: "20000" }] });
    await base.query(`update transactions set location_id = $2 where id = $1`, [inv, walnut]);
    const before = mail.sent.length;
    expect(await runBreakEvenAlerts(base, { now: new Date("2027-03-15T08:00:00Z"), ...opts })).toEqual({ sent: 1, failures: 0 });
    const m = mail.sent.slice(before);
    expect(m.map((x) => [x.to, x.subject])).toEqual([["owner@example.test", "Cones & Tea: Walnut is $1,200 behind break-even this month"]]);
    expect(m[0].text).toContain("Sold $200 so far; $1,400 was needed by yesterday");
    expect(m[0].text).toContain("about $171 a day for the 17 open days left (usually $100)");
    // a week later at most
    expect(await runBreakEvenAlerts(base, { now: new Date("2027-03-20T08:00:00Z"), ...opts })).toEqual({ sent: 0, failures: 0 });
    expect(await runBreakEvenAlerts(base, { now: new Date("2027-03-22T08:00:00Z"), ...opts })).toEqual({ sent: 1, failures: 0 });
    // the 1st: a new month
    expect(await runBreakEvenAlerts(base, { now: new Date("2027-04-01T08:00:00Z"), ...opts })).toEqual({ sent: 0, failures: 0 });
  });
});
