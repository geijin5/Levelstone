import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createInvoice, getTransaction } from "@/lib/services/transactions";
import { createCreditMemo, createSalesReceipt, saveCustomer, saveItem, updateInvoice } from "@/lib/services/sales";
import { convertEstimate, createEstimate } from "@/lib/services/estimates";
import { voidTransaction } from "@/lib/services/accounting";
import { docPdfData } from "@/lib/services/documents";
import {
  filingPeriods, getSalesTaxSettings, recordTaxPayment, salesTaxOwed, saveAgency, saveCode, saveRate, setSalesTaxSettings, setTaxActive, taxBase, taxFormData, taxOn, taxSetup,
} from "@/lib/services/sales-tax";

let base: BaseDb, db: Db, co: string;
let income: string, checking: string, cust: string, exemptCust: string, taxed: string, untaxed: string;
let state: string, county: string, stateCode: string, combo: string;
const today = "2026-12-15";

const balance = async (accountId: string) => Number((await db.query<{ n: string }>(`select coalesce(sum(credit_cents - debit_cents), 0)::text n from ledger_entries where account_id = $1`, [accountId])).rows[0].n);
const trial = async () => Number((await db.query<{ d: string }>(`select coalesce(sum(debit_cents - credit_cents), 0)::text d from ledger_entries where company_id = $1`, [co])).rows[0].d);
const agencyAccount = async (id: string) => (await db.query<{ liability_account_id: string }>(`select liability_account_id from tax_agencies where id = $1`, [id])).rows[0].liability_account_id;
const inv = (lines: { itemId: string; qty: string; rateCents: string; taxable?: boolean }[], extra: Record<string, unknown> = {}) =>
  createInvoice(db, co, { customerId: cust, txnDate: "2026-11-10", dueDate: "2026-12-10", lines, ...extra });

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Tax Books", timezone: "America/Denver" });
  income = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  checking = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
  cust = await saveCustomer(db, co, null, { displayName: "Walk-in" });
  exemptCust = await saveCustomer(db, co, null, { displayName: "Reseller", taxable: false, taxExemptionReason: "resale", taxExemptionDetails: "RS-1" });
  taxed = await saveItem(db, co, null, { itemType: "non_inventory", name: "Chair", unitPriceCents: "10000", incomeAccountId: income });
  untaxed = await saveItem(db, co, null, { itemType: "service", name: "Labor", unitPriceCents: "5000", incomeAccountId: income, taxable: false });
});

describe("the maths", () => {
  it("rounds each rate to the cent, half away from zero", () => {
    expect(taxOn(10000, "7.25")).toBe(725);
    expect(taxOn(999, "2.9")).toBe(29); // 28.971
    expect(taxOn(50, "5")).toBe(3); // 2.5 rounds up
    expect(taxOn(-50, "5")).toBe(-3);
    expect(taxOn(12345, "0")).toBe(0);
  });

  it("taxes the taxable lines less their share of a discount, and shipping only when asked", () => {
    const lines = [{ amountCents: 10000, taxable: true }, { amountCents: 5000, taxable: false }];
    expect(taxBase(lines)).toBe(10000);
    expect(taxBase(lines, 1500)).toBe(9000); // two thirds of the discount
    expect(taxBase(lines, 0, 700)).toBe(10000);
    expect(taxBase(lines, 0, 700, true)).toBe(10700);
  });

  it("makes calendar filing periods from the start date", () => {
    expect(filingPeriods("2026-05-14", "quarterly", "2026-12-15")).toEqual([
      { start: "2026-04-01", end: "2026-06-30" }, { start: "2026-07-01", end: "2026-09-30" }, { start: "2026-10-01", end: "2026-12-31" },
    ]);
    expect(filingPeriods("2026-11-01", "monthly", "2026-12-15").map((p) => p.end)).toEqual(["2026-11-30", "2026-12-31"]);
    expect(filingPeriods("2024-03-01", "annual", "2026-01-01").map((p) => p.start)).toEqual(["2024-01-01", "2025-01-01", "2026-01-01"]);
  });
});

describe("sales tax, off by default", () => {
  it("charges nothing until it's set up and turned on", async () => {
    expect((await getSalesTaxSettings(db, co)).enabled).toBe(false);
    const id = await inv([{ itemId: taxed, qty: "1", rateCents: "10000" }]);
    const t = await getTransaction(db, co, id, today);
    expect([t!.total_cents, t!.tax_cents, t!.tax_code_id]).toEqual([10000, 0, null]);
    await expect(setSalesTaxSettings(db, co, { enabled: true })).rejects.toThrow(/Add an agency/);
  });
});

describe("setup", () => {
  it("gives an agency its own liability account and makes each new rate a choice", async () => {
    state = await saveAgency(db, co, null, { name: "State DOR", frequency: "quarterly", startDate: "2026-01-01" });
    const st = await saveRate(db, co, null, { agencyId: state, name: "State", percent: "6.25" });
    county = await saveAgency(db, co, null, { name: "County", frequency: "monthly", startDate: "2026-10-01" });
    const ct = await saveRate(db, co, null, { agencyId: county, name: "County", percent: "1%" });
    const s = await taxSetup(db, co);
    expect(s.agencies.map((a) => a.account).sort()).toEqual(["County sales tax payable", "State DOR sales tax payable"]);
    stateCode = s.codes.find((c) => c.name === "State")!.id;
    combo = await saveCode(db, co, null, { name: "City", rateIds: [st, ct] });
    expect((await taxSetup(db, co)).codes.find((c) => c.id === combo)!.percent).toBe("7.25");
    await expect(saveRate(db, co, null, { agencyId: state, name: "state", percent: "1" })).rejects.toThrow(/already has a rate/);
    await expect(saveRate(db, co, null, { agencyId: state, name: "Bad", percent: "100" })).rejects.toThrow(/percent/);
    await expect(saveAgency(db, co, null, { name: "State DOR", frequency: "monthly", startDate: "2026-01-01" })).rejects.toThrow(/already have an agency/);
    await setSalesTaxSettings(db, co, { enabled: true, defaultCodeId: stateCode });
    const f = await taxFormData(db, co);
    expect(f.enabled).toBe(true);
    expect(f.choices.find((c) => c.id === combo)?.parts.sort()).toEqual(["1", "6.25"]);
  });
});

describe("charging it", () => {
  it("adds the usual rate to taxable lines and posts it to the agency, not income", async () => {
    const before = await balance(await agencyAccount(state));
    const id = await inv([{ itemId: taxed, qty: "2", rateCents: "10000" }, { itemId: untaxed, qty: "1", rateCents: "5000" }]);
    const t = await getTransaction(db, co, id, today);
    expect([t!.subtotal_cents, t!.tax_cents, t!.total_cents, t!.balance_cents]).toEqual([25000, 1250, 26250, 26250]);
    expect(t!.lines.map((l) => l.taxable)).toEqual([true, false]);
    expect(t!.tax_parts).toEqual([expect.objectContaining({ name: "State", percent: "6.25", cents: 1250 })]);
    expect(await balance(await agencyAccount(state)) - before).toBe(1250);
    const tagged = await db.query(`select 1 from ledger_entries where transaction_id = $1 and tax_rate_id is not null`, [id]);
    expect(tagged.rows.length).toBe(1);
    expect(await trial()).toBe(0);
    const pdf = await docPdfData(db, co, id, today);
    expect(pdf!.totals!.map((x) => x.label)).toContain("Sales tax (State 6.25%)");
  });

  it("splits a combined rate between agencies, after the discount", async () => {
    const id = await inv([{ itemId: taxed, qty: "1", rateCents: "10000" }], { taxCodeId: combo, discountPercent: "10" });
    const t = await getTransaction(db, co, id, today);
    // 9,000 taxed: 562.50 → 563 state, 90 county
    expect([t!.tax_cents, t!.total_cents]).toEqual([653, 9653]);
    const parts = await db.query<{ name: string; credit_cents: string }>(
      `select r.name, e.credit_cents::text from ledger_entries e join tax_rates r on r.id = e.tax_rate_id where e.transaction_id = $1 order by r.name`, [id]);
    expect(parts.rows).toEqual([{ name: "County", credit_cents: "90" }, { name: "State", credit_cents: "563" }]);
  });

  it("charges an exempt customer nothing, and a line can be untaxed by hand", async () => {
    const ex = await createInvoice(db, co, { customerId: exemptCust, txnDate: "2026-11-10", dueDate: "2026-12-10", lines: [{ itemId: taxed, qty: "1", rateCents: "10000" }], taxCodeId: stateCode });
    expect((await getTransaction(db, co, ex, today))!.tax_cents).toBe(0);
    const off = await inv([{ itemId: taxed, qty: "1", rateCents: "10000", taxable: false }]);
    expect((await getTransaction(db, co, off, today))!.tax_cents).toBe(0);
  });

  it("recalculates on edit, and No tax takes it off", async () => {
    const id = await inv([{ itemId: taxed, qty: "1", rateCents: "10000" }]);
    const edit = (extra: Record<string, unknown>) => updateInvoice(db, co, id, { customerId: cust, txnDate: "2026-11-10", dueDate: "2026-12-10", lines: [{ itemId: taxed, qty: "1", rateCents: "10000", taxable: true }], ...extra });
    await edit({ taxCodeId: combo });
    expect((await getTransaction(db, co, id, today))!.total_cents).toBe(10725);
    await edit({ taxCodeId: null });
    const t = await getTransaction(db, co, id, today);
    expect([t!.total_cents, t!.tax_cents, t!.tax_code_id]).toEqual([10000, 0, null]);
    expect((await db.query(`select 1 from ledger_entries where transaction_id = $1 and tax_rate_id is not null`, [id])).rows.length).toBe(0);
  });

  it("taxes sales receipts, and a credit memo gives the tax back", async () => {
    const acct = await agencyAccount(state);
    const before = await balance(acct);
    const r = await createSalesReceipt(db, co, { customerId: cust, txnDate: "2026-11-12", depositToAccountId: checking, lines: [{ itemId: taxed, qty: "1", rateCents: "4000" }] });
    expect((await getTransaction(db, co, r, today))!.total_cents).toBe(4250);
    const cm = await createCreditMemo(db, co, { customerId: cust, txnDate: "2026-11-13", lines: [{ itemId: taxed, qty: "1", rateCents: "4000" }], applyNow: false });
    const c = await getTransaction(db, co, cm, today);
    expect([c!.subtotal_cents, c!.tax_cents, c!.total_cents]).toEqual([4000, 250, 4250]);
    expect(await balance(acct)).toBe(before);
    expect(await trial()).toBe(0);
  });

  it("carries an estimate's rate onto the invoice it becomes", async () => {
    const e = await createEstimate(db, co, { customerId: cust, txnDate: "2026-12-01", lines: [{ itemId: taxed, qty: "1", rateCents: "10000" }], taxCodeId: combo });
    expect((await getTransaction(db, co, e, today))!.total_cents).toBe(10725);
    expect((await db.query(`select 1 from ledger_entries where transaction_id = $1`, [e])).rows.length).toBe(0);
    const i = await convertEstimate(db, co, e, today);
    const t = await getTransaction(db, co, i, today);
    expect([t!.tax_code_id, t!.tax_cents]).toEqual([combo, 725]);
  });
});

describe("what's owed (S41)", () => {
  it("adds up each period, and a payment takes it off", async () => {
    const owed = await salesTaxOwed(db, co, today);
    const st = owed.find((a) => a.id === state)!;
    const q4 = st.periods.find((p) => p.start === "2026-10-01")!;
    expect(q4.collectedCents).toBe(st.owedCents);
    expect(q4.closed).toBe(false);
    expect(q4.taxableCents).toBeGreaterThan(0);
    const before = st.owedCents;
    await expect(recordTaxPayment(db, co, { agencyId: state, bankAccountId: income, txnDate: today, amountCents: 100 })).rejects.toThrow(/bank account/);
    await recordTaxPayment(db, co, { agencyId: state, bankAccountId: checking, txnDate: today, amountCents: 1000, periodStart: "2026-10-01", periodEnd: "2026-12-31" });
    const after = (await salesTaxOwed(db, co, today)).find((a) => a.id === state)!;
    expect(after.owedCents).toBe(before - 1000);
    expect(after.periods.find((p) => p.start === "2026-10-01")!.paidCents).toBe(1000);
    expect(after.payments[0]).toEqual(expect.objectContaining({ cents: 1000, periodStart: "2026-10-01" }));
    // collected stays what sales charged; paying doesn't change it
    expect(after.periods.find((p) => p.start === "2026-10-01")!.collectedCents).toBe(q4.collectedCents);
  });

  it("drops a voided sale's tax", async () => {
    const acct = await agencyAccount(state);
    const before = await balance(acct);
    const id = await inv([{ itemId: taxed, qty: "1", rateCents: "10000" }]);
    expect(await balance(acct)).toBe(before + 625);
    await voidTransaction(db, co, id);
    expect(await balance(acct)).toBe(before);
  });
});

describe("turning it off", () => {
  it("keeps the tax on sales already saved, and charges none on new ones", async () => {
    const kept = await inv([{ itemId: taxed, qty: "1", rateCents: "10000" }]);
    await setSalesTaxSettings(db, co, { enabled: false });
    await setTaxActive(db, co, "code", combo, false);
    expect((await getTransaction(db, co, kept, today))!.tax_cents).toBe(625);
    const fresh = await inv([{ itemId: taxed, qty: "1", rateCents: "10000" }]);
    expect((await getTransaction(db, co, fresh, today))!.tax_cents).toBe(0);
    expect((await taxFormData(db, co)).enabled).toBe(false);
  });
});
