import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { saveCustomer, saveItem } from "@/lib/services/sales";
import { createInvoice } from "@/lib/services/transactions";
import {
  birthdayWindow, codeFromScan, findMembers, getMember, joinRewards, memberIdByCode, publicCard, publicProgram, punchCard, rewardsProgram, runBirthdays,
  saveProgram, setRewardsEnabled, stopRewardsEmails, turnOnRewards, undoLast, giveBirthdayTreat, giveFreeTreat,
} from "@/lib/services/rewards";
import { breakEven, moneyPlan, offSeason, removeFixedCost, saveFixedCost, savePlanSettings, saveSeason } from "@/lib/services/money-plans";

const mail = captureTransport();   // one for the file: its message ids count up
let base: BaseDb, owner: Db, staff: Db, me: string, staffId: string, co: string, walnut: string, park: string, token: string;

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

describe("birthday window", () => {
  it("runs from 3 days before to 7 after, across the new year, and Feb 29 in other years", () => {
    expect(birthdayWindow("2026-07-07", 7, 10)).toMatchObject({ year: 2026, from: "2026-07-07", to: "2026-07-17" });
    expect(birthdayWindow("2026-07-06", 7, 10)).toBeNull();
    expect(birthdayWindow("2026-07-18", 7, 10)).toBeNull();
    expect(birthdayWindow("2027-01-03", 12, 30)).toMatchObject({ year: 2026, date: "2026-12-30" });
    expect(birthdayWindow("2026-12-30", 1, 2)).toMatchObject({ year: 2027, date: "2027-01-02" });
    expect(birthdayWindow("2027-02-28", 2, 29)).toMatchObject({ date: "2027-02-28" });
    expect(birthdayWindow("2026-07-10", null, null)).toBeNull();
  });
  it("reads a card's code from its scanned address", () => {
    expect(codeFromScan("https://books.example.test/card/AbCdEfGhIjKlMnOpQrStUvWx")).toBe("AbCdEfGhIjKlMnOpQrStUvWx");
    expect(codeFromScan("AbCdEfGhIjKlMnOpQrStUvWx")).toBe("AbCdEfGhIjKlMnOpQrStUvWx");
    expect(codeFromScan("012345678905")).toBeNull();
  });
});

describe("rewards club", () => {
  it("customers join on the sign-up link and get their card by email", async () => {
    expect(await rewardsProgram(owner, co)).toBeNull();
    await turnOnRewards(owner, co);
    await expect(turnOnRewards(staff, co)).rejects.toThrow();
    await saveProgram(owner, co, { punchesNeeded: 3, reward: "a free single scoop", birthdayEnabled: true, birthdayReward: "a free kids cone" });
    token = (await rewardsProgram(owner, co))!.token;
    expect(await publicProgram(base, token)).toMatchObject({ business: "Cones & Tea", punches_needed: 3, shops: [{ name: "Park" }, { name: "Walnut" }] });

    const join = (x: object, ip = "10.0.0.1") => joinRewards(base, { token, name: "Pat Lee", email: "Pat@Example.test", ...x }, ip, { transport: mail, backoffMs: [0, 0] });
    await expect(join({ email: "nope" })).rejects.toThrow(/email/);
    await expect(join({ birthMonth: "2" })).rejects.toThrow(/month and the day/);
    await expect(join({ birthMonth: "2", birthDay: "30" })).rejects.toThrow(/that many days/);
    const r = await join({ birthMonth: "7", birthDay: "10", locationId: walnut });
    expect(r.status).toBe("joined");
    expect(mail.sent[0].subject).toBe("Your Cones & Tea rewards card");
    expect(mail.sent[0].text).toContain(`/card/${(r as { code: string }).code}`);
    // the same email again: no second card, the link again by email, and nothing shown on screen
    expect(await join({ name: "Someone else" })).toEqual({ status: "exists" });
    expect(mail.sent[1].subject).toMatch(/again/);
    expect(await join({ name: "Bot", email: "bot@example.test", website: "http://spam.test" })).toEqual({ status: "ignored" });
    for (let i = 0; i < 10; i++) await join({ name: `Guest ${i}`, email: `x${i}@example.test` }, "10.9.9.9");
    await expect(join({ email: "x11@example.test" }, "10.9.9.9")).rejects.toThrow(/Too many/);
    await setRewardsEnabled(owner, co, false);
    await expect(join({ email: "late@example.test" }, "10.2.2.2")).rejects.toThrow(/closed/);
    await setRewardsEnabled(owner, co, true);
  });

  it("staff punch cards; every 3rd makes a free treat; undo puts it back exactly", async () => {
    const code = (await base.query<{ card_code: string }>(`select card_code from rewards_members where email = 'pat@example.test'`)).rows[0].card_code;
    const id = (await memberIdByCode(staff, co, code))!;
    const c = { db: staff, companyId: co, userId: staffId, locationId: walnut };
    expect(await punchCard(c, id, 2)).toMatchObject({ earned: 0, punches: 2, free_waiting: 0 });
    expect(await punchCard(c, id, 5)).toMatchObject({ earned: 2, punches: 1, free_waiting: 2 });
    expect(await undoLast(c, id)).toBe("punch");
    expect((await getMember(staff, co, id, "2026-07-01", staffId))).toMatchObject({ punches: 2, free_waiting: 0 });
    await punchCard(c, id, 1);
    await giveFreeTreat(c, id);
    await expect(giveFreeTreat(c, id)).rejects.toThrow(/no free treat/);
    // someone else's change isn't yours to undo
    await expect(undoLast({ ...c, db: owner, userId: me }, id)).rejects.toThrow(/your own/);
    expect((await publicCard(base, code))).toMatchObject({ first_name: "Pat", punches: 0, needed: 3, free_waiting: 0, has_birthday: true });
    expect((await findMembers(staff, co, "pat")).map((m) => m.name)).toEqual(["Pat Lee"]);
    await expect(punchCard(c, id, 0)).rejects.toThrow(/1 to 20/);
  });

  it("gives the birthday treat once a year, and emails it a few days before, once", async () => {
    const id = (await findMembers(owner, co, "pat"))[0].id;
    const c = { db: staff, companyId: co, userId: staffId };
    await expect(giveBirthdayTreat(c, id, "2026-06-01")).rejects.toThrow(/isn’t their birthday/);
    await giveBirthdayTreat(c, id, "2026-07-09");
    await expect(giveBirthdayTreat(c, id, "2026-07-12")).rejects.toThrow(/this year’s/);
    expect((await getMember(owner, co, id, "2026-07-12", me))!.birthday).toMatchObject({ used: true });

    const before = mail.sent.length;
    // July 10th in Chicago; the job runs at 09:17 UTC
    const at = (d: string) => new Date(`${d}T15:00:00Z`);
    expect(await runBirthdays(base, { now: at("2026-07-05"), transport: mail, backoffMs: [0, 0] })).toEqual({ sent: 0, failures: 0 });
    expect(await runBirthdays(base, { now: at("2026-07-07"), transport: mail, backoffMs: [0, 0] })).toEqual({ sent: 1, failures: 0 });
    expect(mail.sent[before].subject).toBe("A birthday treat from Cones & Tea");
    expect(mail.sent[before].text).toMatch(/a free kids cone.*Friday, July 17/s);
    expect(await runBirthdays(base, { now: at("2026-07-09"), transport: mail, backoffMs: [0, 0] })).toEqual({ sent: 0, failures: 0 });
    // stopped: nothing next year
    const code = (await base.query<{ card_code: string }>(`select card_code from rewards_members where id = $1`, [id])).rows[0].card_code;
    await stopRewardsEmails(base, code);
    expect(await runBirthdays(base, { now: at("2027-07-08"), transport: mail, backoffMs: [0, 0] })).toEqual({ sent: 0, failures: 0 });
    expect((await publicCard(base, code))!.emails_ok).toBe(false);
  });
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
