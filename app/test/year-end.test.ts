import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createJournalEntry } from "@/lib/services/accounting";
import { defaultFormFor, defaultLine, lineFor } from "@/lib/tax/forms";
import {
  addDays, fiscalYearOf, monthBefore, runYearEnd, setAccountTaxLine, setTaxForm, taxWorksheet, yearEndPack, yearEndRecipients, yearEndSchedule,
} from "@/lib/services/year-end";

// Year-end emails: a review reminder a month before the fiscal year ends, and the tax worksheet
// with the year's statements two days after it ends (services/year-end.ts, run by the daily job).

const FY = { start: "2025-01-01", end: "2025-12-31" };
const at = (day: string) => new Date(`${day}T15:00:00Z`); // mid-morning in New York
let base: BaseDb, db: Db, co: string;
const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const t = captureTransport();

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base, "owner@year-end.example"));
  co = await createCompany(db, { name: "Year End Books", timezone: "America/New_York" });
  // books started well before the year in question
  await base.query(`update companies set created_at = '2024-11-01', settings = settings || '{"email":"books@year-end.example"}' where id = $1`, [co]);
  const checking = await acct("Checking");
  const je = (txnDate: string, debit: string, credit: string, cents: number) =>
    createJournalEntry(db, co, { txnDate, lines: [{ accountId: debit, debitCents: cents }, { accountId: credit, creditCents: cents }] });
  await je("2025-06-15", checking, await acct("Service income"), 100000);
  await je("2025-06-16", await acct("Discounts given"), checking, 5000);
  await je("2025-06-17", await acct("Advertising and marketing"), checking, 20000);
  await je("2025-06-18", await acct("Meals"), checking, 3000);
  await je("2026-01-10", await acct("Advertising and marketing"), checking, 777); // next year: not in the 2025 pack
});

describe("dates", () => {
  it("a month before, the fiscal year, the schedule", () => {
    expect(monthBefore("2026-12-31")).toBe("2026-11-30");
    expect(monthBefore("2026-03-31")).toBe("2026-02-28");
    expect(monthBefore("2026-06-30")).toBe("2026-05-30");
    expect(addDays("2025-12-31", 2)).toBe("2026-01-02");
    expect(fiscalYearOf("2026-03-15", 7)).toEqual({ start: "2025-07-01", end: "2026-06-30" });
    expect(fiscalYearOf("2026-07-01", 7)).toEqual({ start: "2026-07-01", end: "2027-06-30" });
    const s = yearEndSchedule("2026-01-01", 1);
    expect(s).toMatchObject({ reviewOn: "2026-11-30", packOn: "2027-01-02", lastPackOn: "2026-01-02", last: { start: "2025-01-01", end: "2025-12-31" } });
  });
});

describe("tax form lines", () => {
  it("the form follows the business type", () => {
    expect(defaultFormFor("sole_prop")).toBe("schedule_c");
    expect(defaultFormFor("llc")).toBe("schedule_c");
    expect(defaultFormFor(null)).toBe("schedule_c");
    expect(defaultFormFor("partnership")).toBe("f1065");
    expect(defaultFormFor("s_corp")).toBe("f1120s");
    expect(defaultFormFor("c_corp")).toBe("f1120");
    expect(defaultFormFor("nonprofit")).toBe("f990");
  });

  it("accounts land on a line from their type, detail type and name", () => {
    const a = (account_type: string, detail_type: string, name: string) => ({ account_type, detail_type, name });
    expect(defaultLine("schedule_c", a("income", "service_fee_income", "Service income"))).toBe("1");
    expect(defaultLine("schedule_c", a("income", "discounts_refunds_given", "Discounts given"))).toBe("2");
    expect(defaultLine("schedule_c", a("cost_of_goods_sold", "supplies_materials_cogs", "Cost of goods sold"))).toBe("4");
    expect(defaultLine("schedule_c", a("expense", "advertising_promotional", "Advertising and marketing"))).toBe("8");
    expect(defaultLine("schedule_c", a("expense", "entertainment_meals", "Meals"))).toBe("24b");
    expect(defaultLine("schedule_c", a("expense", "Rent", "Office rent"))).toBe("20b");
    expect(defaultLine("schedule_c", a("expense", "Other business expenses", "Bank and card fees"))).toBe("27a");
    expect(defaultLine("schedule_c", a("other_expense", "Penalties and fines", "Late filing penalty"))).toBe("none");
    expect(defaultLine("schedule_c", a("bank", "checking", "Checking"))).toBeNull();
    // a form without its own line for something puts it on its "other" line
    expect(defaultLine("f1065", a("expense", "advertising_promotional", "Advertising"))).toBe("21");
    expect(defaultLine("f1120s", a("expense", "advertising_promotional", "Advertising"))).toBe("16");
    expect(defaultLine("f990", a("expense", "Utilities", "Electric"))).toBe("16");
  });

  it("a line chosen for another form is ignored", () => {
    const ads = { account_type: "expense", detail_type: "advertising_promotional", name: "Ads", tax_line: "f1065:21" };
    expect(lineFor("schedule_c", ads)).toBe("8");
    expect(lineFor("f1065", ads)).toBe("21");
    expect(lineFor("schedule_c", { ...ads, tax_line: "schedule_c:not_a_line" })).toBe("8");
  });
});

describe("worksheet and pack", () => {
  it("adds up the year on the form's lines, the way the form asks", async () => {
    const ws = await taxWorksheet(db, co, FY, "schedule_c", "accrual");
    const line = (code: string) => ws.lines.find((l) => l.code === code);
    expect(line("1")?.cents).toBe(100000);
    expect(line("2")?.cents).toBe(5000); // returns and allowances: given back, shown positive, subtracted
    expect(line("8")?.cents).toBe(20000);
    expect(line("24b")?.cents).toBe(3000);
    expect(ws.incomeCents).toBe(95000);
    expect(ws.expenseCents).toBe(23000);
  });

  it("follows the user's own line, for this form only", async () => {
    await setAccountTaxLine(db, co, await acct("Advertising and marketing"), "schedule_c", "27a");
    let ws = await taxWorksheet(db, co, FY, "schedule_c", "accrual");
    expect(ws.lines.find((l) => l.code === "27a")?.accounts[0]).toMatchObject({ cents: 20000, chosen: true });
    expect(ws.lines.find((l) => l.code === "8")).toBeUndefined();
    await expect(setAccountTaxLine(db, co, await acct("Advertising and marketing"), "schedule_c", "99")).rejects.toThrow(/isn't on the form/);
    await expect(setAccountTaxLine(db, co, await acct("Checking"), "schedule_c", "8")).rejects.toThrow(/isn't one that goes/);
    await setAccountTaxLine(db, co, await acct("Advertising and marketing"), "schedule_c", null);
    ws = await taxWorksheet(db, co, FY, "schedule_c", "accrual");
    expect(ws.lines.find((l) => l.code === "8")?.cents).toBe(20000);
    await expect(setTaxForm(db, co, "f9999")).rejects.toThrow(/Choose a tax form/);
  });

  it("the pack: one PDF and a CSV each", async () => {
    const p = await yearEndPack(db, co, FY);
    expect(Buffer.from(p.pdf).subarray(0, 5).toString()).toBe("%PDF-");
    expect(p.csvs.map((c) => c.name)).toEqual(["tax-worksheet.csv", "profit-and-loss.csv", "balance-sheet.csv", "trial-balance.csv"]);
    const ws = p.csvs[0].content;
    expect(ws).toContain("Schedule C (Form 1040)");
    expect(ws).toMatch(/1,Line 1: Gross receipts or sales,4000 Service income,1000\.00,Automatic/);
    expect(p.netIncome).toBe(72000);
  });

  it("no tax form chosen: the reports without a worksheet", async () => {
    await setTaxForm(db, co, "none");
    const p = await yearEndPack(db, co, FY);
    expect(p.worksheet).toBeNull();
    expect(p.csvs.map((c) => c.name)).toEqual(["profit-and-loss.csv", "balance-sheet.csv", "trial-balance.csv"]);
    await base.query(`update companies set settings = settings - 'tax_form' where id = $1`, [co]);
  });
});

describe("the daily run", () => {
  const ours = () => t.sent.filter((m) => m.subject.startsWith("Year End Books"));

  it("sends nothing before the review date", async () => {
    expect(await runYearEnd(base, { now: at("2025-11-29"), transport: t })).toEqual({ reviews: 0, packs: 0, failures: 0 });
    expect(ours()).toHaveLength(0);
  });

  it("a month before the year ends: the review reminder, once, to the business email", async () => {
    expect(await runYearEnd(base, { now: at("2025-11-30"), transport: t })).toMatchObject({ reviews: 1, packs: 0 });
    const m = ours()[0];
    expect(m.to).toBe("books@year-end.example");
    expect(m.subject).toBe("Year End Books: your fiscal year ends Dec 31, 2025. Time to check your books");
    expect(m.text).toContain("Company details are complete: Add your legal name, EIN, address");
    expect(m.text).toContain("We assumed Schedule C (Form 1040)");
    expect(m.attachments ?? []).toHaveLength(0);
    for (const day of ["2025-11-30", "2025-12-15", "2025-12-31", "2026-01-01"]) await runYearEnd(base, { now: at(day), transport: t });
    expect(ours()).toHaveLength(1);
  });

  it("two days after it ends: the worksheet and reports, once", async () => {
    expect(await runYearEnd(base, { now: at("2026-01-02"), transport: t })).toMatchObject({ reviews: 0, packs: 1 });
    const m = ours()[1];
    expect(m.subject).toBe("Year End Books: tax worksheet and year-end reports for 2025 fiscal year");
    expect(m.text).toContain("Net income for the year: $720.00.");
    expect(m.attachments!.map((a) => a.name)).toEqual([
      "year-end-2025.pdf", "year-end-2025-tax-worksheet.csv", "year-end-2025-profit-and-loss.csv", "year-end-2025-balance-sheet.csv", "year-end-2025-trial-balance.csv",
    ]);
    await runYearEnd(base, { now: at("2026-01-03"), transport: t });
    expect(ours()).toHaveLength(2);
  });

  it("no business email: every admin gets them", async () => {
    await base.query(`update companies set settings = settings - 'email' where id = $1`, [co]);
    expect(await yearEndRecipients(base, co)).toEqual({ to: ["owner@year-end.example"], source: "admins" });
    await base.query(`update companies set settings = settings || '{"email":"books@year-end.example"}' where id = $1`, [co]);
  });

  it("a send that fails is tried again the next day", async () => {
    const down = { name: "down", send: async () => { throw new Error("provider down"); } };
    const quiet = console.error;
    console.error = () => {};
    try {
      // the 2026 review is due from Nov 30, 2026
      expect(await runYearEnd(base, { now: at("2026-11-30"), transport: down })).toMatchObject({ reviews: 0, failures: 1 });
    } finally {
      console.error = quiet;
    }
    expect(await runYearEnd(base, { now: at("2026-12-01"), transport: t })).toMatchObject({ reviews: 1 });
    const rows = (await base.query<{ status: string }>(`select status from email_messages where company_id = $1 and kind = 'year_end_review' order by created_at`, [co])).rows;
    expect(rows.map((r) => r.status)).toEqual(["sent", "failed", "sent"]);
  });

  it("books started after the year ended get no pack for it", async () => {
    const other = asUser(base, await makeUser(base));
    const newCo = await createCompany(other, { name: "Started Late", timezone: "America/New_York" });
    await base.query(`update companies set created_at = '2026-01-01T12:00:00Z' where id = $1`, [newCo]);
    await runYearEnd(base, { now: at("2026-01-05"), transport: t });
    expect(t.sent.filter((m) => m.subject.startsWith("Started Late"))).toHaveLength(0);
  });
});
