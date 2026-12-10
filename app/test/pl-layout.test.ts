import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createAccount, createJournalEntry } from "@/lib/services/accounting";
import { profitAndLoss, type ReportRow } from "@/lib/services/reports";
import { getPlLayout, plCustomFor, resetPlLayout, savePlLayout } from "@/lib/services/pl-layout";
import { addTrip, deleteTrip, listTrips, mileageCsv, mileageSummary, milesByMonth, removeMileageRate, setMileageRate } from "@/lib/services/mileage";
import { yearEndPack } from "@/lib/services/year-end";
import { STANDARD_LAYOUT } from "@/lib/reports/pl-layout";

// A customized profit and loss (Reports → Profit and loss → Customize) and the mileage log behind its
// Mileage line: hide accounts (and take them out of the totals), rename rows, show empty accounts.

const FY = { start: "2026-01-01", end: "2026-12-31" };
let base: BaseDb, db: Db, co: string, owner: string;
const ids: Record<string, string> = {};
const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const pl = async () => profitAndLoss(db, co, FY.start, FY.end, "accrual", await plCustomFor(db, co, FY.start, FY.end));
const row = (rows: ReportRow[], label: string) => rows.find((r) => r.label === label) as (ReportRow & { cents: number }) | undefined;
const labels = (rows: ReportRow[]) => rows.map((r) => r.label);

beforeAll(async () => {
  base = await freshDb();
  owner = await makeUser(base, "owner@pl-layout.example");
  db = asUser(base, owner);
  co = await createCompany(db, { name: "Propane and Co", timezone: "America/New_York" });
  const checking = await acct("Checking");
  ids.propane = await createAccount(db, co, { name: "Propane", number: "6100", accountType: "expense", detailType: "Utilities" });
  ids.ownerPay = await createAccount(db, co, { name: "Owner's pay", number: "6500", accountType: "expense", detailType: "Other business expenses" });
  ids.ownerBonus = await createAccount(db, co, { name: "Owner's bonus", number: "6510", accountType: "expense", detailType: "Other business expenses", parentId: ids.ownerPay });
  const je = (debit: string, credit: string, cents: number) =>
    createJournalEntry(db, co, { txnDate: "2026-03-10", lines: [{ accountId: debit, debitCents: cents }, { accountId: credit, creditCents: cents }] });
  await je(checking, await acct("Service income"), 500000);
  await je(ids.propane, checking, 40000);
  await je(ids.ownerPay, checking, 200000);
  await je(ids.ownerBonus, checking, 50000);
});

describe("the standard profit and loss", () => {
  it("has every account with activity, owner's pay included", async () => {
    const r = await pl();
    expect(r.title).toBe("Profit and loss");
    expect(row(r.rows, "6100 Propane")?.cents).toBe(40000);
    expect(row(r.rows, "6500 Owner's pay")?.cents).toBe(250000);
    expect(r.netIncome).toBe(500000 - 40000 - 250000);
    expect(labels(r.rows)).not.toContain("6040 Meals");
    expect(r.notes).toBeUndefined();
  });
});

describe("a customized profit and loss", () => {
  it("leaves out hidden accounts and their sub-accounts, from the rows and the totals, and says so", async () => {
    await savePlLayout(db, co, owner, { ...STANDARD_LAYOUT, hidden: [ids.ownerPay] });
    const r = await pl();
    expect(labels(r.rows)).not.toContain("6500 Owner's pay");
    expect(labels(r.rows)).not.toContain("6510 Owner's bonus");
    expect(row(r.rows, "Total expenses")?.cents).toBe(40000);
    expect(r.netIncome).toBe(460000);
    expect(r.notes).toEqual(["Left out: 6500 Owner's pay (expenses), $2,500.00."]);
  });

  it("renames rows, retitles the report and shows accounts with nothing in the period", async () => {
    await savePlLayout(db, co, owner, { title: "Shop P&L", hidden: [ids.ownerPay], labels: { [ids.propane]: "Propane (tank fills)" }, showZero: true, mileage: false });
    const r = await pl();
    expect(r.title).toBe("Shop P&L");
    expect(row(r.rows, "Propane (tank fills)")?.cents).toBe(40000);
    expect(row(r.rows, "6040 Meals")?.cents).toBe(0);
    expect(r.netIncome).toBe(460000);
  });

  it("pinned accounts show at zero; new books have Product sales and Product orders", async () => {
    const sales = await acct("Product sales");
    const orders = await acct("Product orders");
    expect(orders).toBeTruthy();
    await savePlLayout(db, co, owner, { ...(await getPlLayout(db, co)), showZero: false, pinned: [sales, orders] });
    const r = await pl();
    expect(row(r.rows, "4100 Product sales")?.cents).toBe(0);
    expect(row(r.rows, "6055 Product orders")?.cents).toBe(0);
    expect(row(r.rows, "6040 Meals")).toBeUndefined();
    expect(r.netIncome).toBe(460000);
  });

  it("adds a mileage line from the business trips in the log, at the company's rate", async () => {
    await addTrip(db, co, owner, { date: "2026-02-01", startPlace: "Shop", endPlace: "Smith job", miles: 100, purpose: "business" });
    await addTrip(db, co, owner, { date: "2026-02-02", miles: 50.5, purpose: "business", vehicle: "Truck" });
    await addTrip(db, co, owner, { date: "2026-02-03", miles: 30, purpose: "personal" });
    await addTrip(db, co, owner, { date: "2025-12-31", miles: 999, purpose: "business" }); // last year
    expect(await mileageSummary(db, co, FY.start, FY.end)).toMatchObject({ miles: 150.5, trips: 2, rateCents: 70, cents: 10535 });
    await setMileageRate(db, co, 72.5);
    expect((await mileageSummary(db, co, FY.start, FY.end)).cents).toBe(10911); // 150.5 × 72.5 = 10911.25

    await savePlLayout(db, co, owner, { ...(await getPlLayout(db, co)), mileage: true, labels: { mileage: "Truck mileage" } });
    const r = await pl();
    const m = row(r.rows, "Truck mileage");
    expect(m).toMatchObject({ kind: "account", accountId: "", cents: 10911 });
    expect(row(r.rows, "Total expenses")?.cents).toBe(40000 + 10911);
    expect(r.netIncome).toBe(460000 - 10911);
    expect(r.notes?.[1]).toMatch(/^Truck mileage: 150\.5 miles of business trips in the mileage log, at 72\.5¢ a mile\./);
    // the Propane name went when the labels were replaced
    expect(row(r.rows, "6100 Propane")?.cents).toBe(40000);
  });

  it("the year-end pack uses the layout, and puts the mileage on the car and truck line", async () => {
    const p = await yearEndPack(db, co, FY);
    expect(p.netIncome).toBe(460000 - 10911);
    const line9 = p.worksheet!.lines.find((l) => l.code === "9")!;
    expect(line9.accounts).toEqual([expect.objectContaining({ id: "mileage", cents: 10911 })]);
    const csv = p.csvs.find((c) => c.name === "profit-and-loss.csv")!.content;
    expect(csv).toContain("Truck mileage,109.11");
    expect(csv).not.toContain("Owner's pay,");
    expect(csv).toContain("Left out: 6500 Owner's pay");
  });

  it("a rate that changes during the year: each trip at the rate on its date, and the P&L can show a line per rate", async () => {
    await setMileageRate(db, co, 80, "2026-02-02");
    const sum = await mileageSummary(db, co, FY.start, FY.end);
    expect(sum).toMatchObject({ miles: 150.5, trips: 2, cents: 7250 + 4040, rateCents: 80, used: [{ cents: 72.5, miles: 100, from: FY.start, to: "2026-02-01" }, { cents: 80, miles: 50.5, from: "2026-02-02", to: FY.end }] });
    expect(sum.schedule).toEqual([{ from: null, cents: 72.5 }, { from: "2026-02-02", cents: 80 }]);

    const one = await pl();
    expect(row(one.rows, "Truck mileage")?.cents).toBe(11290);
    expect(one.notes?.[1]).toMatch(/^Truck mileage: 150\.5 miles of business trips in the mileage log: 100 miles at 72\.5¢ a mile \(Jan 1 to Feb 1, 2026\) and 50\.5 miles at 80¢ a mile \(Feb 2 to Dec 31, 2026\), each trip at the rate on its date\./);

    await savePlLayout(db, co, owner, { ...(await getPlLayout(db, co)), mileageByRate: true });
    const split = await pl();
    expect(row(split.rows, "Truck mileage: 100 miles at 72.5¢ a mile, Jan 1 to Feb 1, 2026")?.cents).toBe(7250);
    expect(row(split.rows, "Truck mileage: 50.5 miles at 80¢ a mile, Feb 2 to Dec 31, 2026")?.cents).toBe(4040);
    expect(row(split.rows, "Total expenses")?.cents).toBe(40000 + 11290);
    expect(split.notes?.filter((n) => n.startsWith("Truck mileage")).length).toBe(1);
    const csv = (await yearEndPack(db, co, FY)).csvs.find((c) => c.name === "profit-and-loss.csv")!.content;
    expect(csv).toContain(`"  Truck mileage: 100 miles at 72.5¢ a mile, Jan 1 to Feb 1, 2026",72.50`);
    expect(csv).toContain(`"  Truck mileage: 50.5 miles at 80¢ a mile, Feb 2 to Dec 31, 2026",40.40`);

    const trips = await listTrips(db, co, FY.start, FY.end);
    expect(milesByMonth(trips, sum.schedule)).toEqual([{ month: "2026-02", trips: 3, business: 150.5, personal: 30, cents: 11290 }]);
    const log = mileageCsv(trips, sum.schedule, "Log");
    expect(log).toContain(",100,,72.5,72.50");
    expect(log).toContain(",50.5,,80,40.40");
    expect(log).toContain("Value, each trip at the rate on its date");

    // taking the change away puts every trip back on the one rate
    await removeMileageRate(db, co, "2026-02-02");
    expect((await mileageSummary(db, co, FY.start, FY.end)).cents).toBe(10911);
    await expect(removeMileageRate(db, co, null)).rejects.toThrow(/only rate/);
    await expect(setMileageRate(db, co, 80, "July")).rejects.toThrow(/date the rate starts/);
    await savePlLayout(db, co, owner, { ...(await getPlLayout(db, co)), mileageByRate: false });
  });

  it("only this company's accounts; the standard layout removes the saved one", async () => {
    const other = asUser(base, await makeUser(base));
    const otherCo = await createCompany(other, { name: "Elsewhere", timezone: "America/New_York" });
    const foreign = (await other.query<{ id: string }>(`select id from accounts where company_id = $1 limit 1`, [otherCo])).rows[0].id;
    await expect(savePlLayout(db, co, owner, { ...STANDARD_LAYOUT, hidden: [foreign] })).rejects.toThrow(/aren't in these books/);
    await expect(savePlLayout(db, co, owner, { ...STANDARD_LAYOUT, labels: { nope: "x" } })).rejects.toThrow(/Unknown row/);
    await resetPlLayout(db, co);
    expect(await getPlLayout(db, co)).toEqual(STANDARD_LAYOUT);
    expect((await pl()).notes).toBeUndefined();
  });
});

describe("mileage log", () => {
  it("checks trips; deletes them; only admins set the rate", async () => {
    await expect(addTrip(db, co, owner, { date: "2026-02-01", miles: 0, purpose: "business" })).rejects.toThrow(/Enter the miles/);
    await expect(addTrip(db, co, owner, { date: "2026-02-01", miles: 1.234, purpose: "business" })).rejects.toThrow(/two decimals/);
    const trips = await listTrips(db, co, FY.start, FY.end);
    expect(trips.map((t) => t.trip_date)).toEqual(["2026-02-03", "2026-02-02", "2026-02-01"]);
    await deleteTrip(db, co, trips[0].id);
    await expect(deleteTrip(db, co, trips[0].id)).rejects.toThrow(/isn't in the log/);
    await expect(setMileageRate(db, co, 1000)).rejects.toThrow(/between 0 and 500/);

    const staff = await makeUser(base);
    await base.query(`insert into company_members (company_id, user_id, role) values ($1, $2, 'standard')`, [co, staff]);
    await expect(setMileageRate(asUser(base, staff), co, 65)).rejects.toThrow(/Only an admin/);
    // staff can log trips and save the layout
    await addTrip(asUser(base, staff), co, staff, { date: "2026-04-01", miles: 12, purpose: "business" });
    await savePlLayout(asUser(base, staff), co, staff, { ...STANDARD_LAYOUT, showZero: true });
    expect((await getPlLayout(db, co)).showZero).toBe(true);
  });
});
