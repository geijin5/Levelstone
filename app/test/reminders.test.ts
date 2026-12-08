import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice, createPayment } from "@/lib/services/transactions";
import { createJournalEntry } from "@/lib/services/accounting";
import { runOverdueReminders, sendOverdueReminder, setCustomerReminders, setReminderSettings, stepDue } from "@/lib/services/reminders";
import { estTaxFigures, installmentDue, installments, nextInstallment, runEstimatedTax, setEstTaxSettings } from "@/lib/services/estimated-tax";
import { savePlLayout } from "@/lib/services/pl-layout";
import { addTrip } from "@/lib/services/mileage";
import { STANDARD_LAYOUT } from "@/lib/reports/pl-layout";

// Overdue invoice reminders to customers, and quarterly estimated tax reminders to the business,
// both sent by the daily job.

const at = (day: string) => new Date(`${day}T15:00:00Z`); // mid-morning in New York
let base: BaseDb, me: Db, co: string, item: string, bank: string, pat: string, quiet: string;
const t = captureTransport();
const remindersFor = async (invoiceId: string) =>
  (await base.query<{ status: string; idempotency_key: string }>(`select status, idempotency_key from email_messages where transaction_id = $1 and kind = 'reminder' order by created_at`, [invoiceId])).rows;

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base, "owner@remind.example"));
  co = await createCompany(me, { name: "Remind Books", timezone: "America/New_York" });
  await base.query(`update companies set created_at = '2025-06-01', settings = settings || '{"email":"hello@remind.example"}' where id = $1`, [co]);
  const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  bank = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
  item = await createItem(me, co, { name: "Work", type: "service", incomeAccountId: income });
  pat = await createContact(me, co, { kind: "customer", displayName: "Pat", email: "pat@example.test" });
  quiet = await createContact(me, co, { kind: "customer", displayName: "Quiet", email: "quiet@example.test" });
});

describe("overdue reminders", () => {
  it("picks the step due today, and skips steps long past", () => {
    expect(stepDue("2026-03-01", "2026-03-03", [3, 14, 30])).toBeNull();
    expect(stepDue("2026-03-01", "2026-03-04", [3, 14, 30])).toBe(3);
    expect(stepDue("2026-03-01", "2026-03-11", [3, 14, 30])).toBe(3);
    expect(stepDue("2026-03-01", "2026-03-12", [3, 14, 30])).toBeNull(); // more than a week after step 3
    expect(stepDue("2026-03-01", "2026-03-15", [3, 14, 30])).toBe(14);
    expect(stepDue("2026-03-01", "2026-09-01", [3, 14, 30])).toBeNull();
  });

  it("are off until turned on; then each step goes once, from the business, with the PDF", async () => {
    const inv = await createInvoice(me, co, { customerId: pat, txnDate: "2026-02-01", dueDate: "2026-03-01", lines: [{ itemId: item, qty: "1", rateCents: "10000" }] });
    expect(await runOverdueReminders(base, { now: at("2026-03-04"), transport: t })).toEqual({ sent: 0, failures: 0 });
    await expect(setReminderSettings(me, co, { enabled: true, days: [0] })).rejects.toThrow(/At least 1 day/);
    await setReminderSettings(me, co, { enabled: true, days: [14, 3, 30, 3] });
    expect((await me.query<{ r: unknown }>(`select settings->'reminders' as r from companies where id = $1`, [co])).rows[0].r).toEqual({ enabled: true, days: [3, 14, 30] });

    expect(await runOverdueReminders(base, { now: at("2026-03-04"), transport: t })).toEqual({ sent: 1, failures: 0 });
    const m = t.sent.at(-1)!;
    expect(m.to).toBe("pat@example.test");
    expect(m.subject).toMatch(/^Reminder: invoice \d+ from Remind Books is 3 days overdue$/);
    expect(m.fromName).toBe("Remind Books via Levelstone");
    expect(m.replyTo).toBe("hello@remind.example");
    expect(m.text).toContain("$100.00 is still owed.");
    expect(m.text).toMatch(/\/pay\/[\w-]+/);
    expect(m.attachments?.some((a) => a.contentType === "application/pdf")).toBe(true);
    await runOverdueReminders(base, { now: at("2026-03-05"), transport: t });
    expect(await remindersFor(inv)).toHaveLength(1);

    // part paid: says so; step 14 goes
    await createPayment(me, co, { customerId: pat, txnDate: "2026-03-10", amountCents: 4000, depositToAccountId: bank, applications: [{ invoiceId: inv, amountCents: 4000 }] });
    expect(await runOverdueReminders(base, { now: at("2026-03-15"), transport: t })).toMatchObject({ sent: 1 });
    expect(t.sent.at(-1)!.text).toContain("Thank you for what you've paid so far; $60.00 is still owed.");

    // paid in full: no step 30
    await createPayment(me, co, { customerId: pat, txnDate: "2026-03-20", amountCents: 6000, depositToAccountId: bank, applications: [{ invoiceId: inv, amountCents: 6000 }] });
    await runOverdueReminders(base, { now: at("2026-03-31"), transport: t });
    expect((await remindersFor(inv)).map((r) => r.idempotency_key)).toEqual([`reminder:${inv}:3`, `reminder:${inv}:14`]);
  });

  it("leaves out a customer who's turned off, and retries a failed send the next day", async () => {
    const off = await createInvoice(me, co, { customerId: quiet, txnDate: "2026-04-01", dueDate: "2026-04-10", lines: [{ itemId: item, qty: "1", rateCents: "5000" }] });
    await setCustomerReminders(me, co, quiet, false);
    await runOverdueReminders(base, { now: at("2026-04-14"), transport: t });
    expect(await remindersFor(off)).toHaveLength(0);
    await setCustomerReminders(me, co, quiet, true);

    const down = { name: "down", send: async () => { throw new Error("provider down"); } };
    const err = console.error;
    console.error = () => {};
    try {
      expect(await runOverdueReminders(base, { now: at("2026-04-14"), transport: down, backoffMs: [] })).toMatchObject({ sent: 0, failures: 1 });
    } finally {
      console.error = err;
    }
    expect(await runOverdueReminders(base, { now: at("2026-04-15"), transport: t })).toMatchObject({ sent: 1 });
    expect((await remindersFor(off)).map((r) => r.status)).toEqual(["failed", "sent"]);
  });

  it("a reminder sent by hand goes even after the automatic ones", async () => {
    const inv = await createInvoice(me, co, { customerId: pat, txnDate: "2026-05-01", dueDate: "2026-05-05", lines: [{ itemId: item, qty: "1", rateCents: "2500" }] });
    expect(await sendOverdueReminder(me, co, inv, "manual", { today: "2026-05-06", transport: t })).toMatchObject({ status: "sent", to: ["pat@example.test"] });
    expect(t.sent.at(-1)!.subject).toMatch(/is 1 day overdue$/);
    expect((await sendOverdueReminder(me, co, inv, "manual", { today: "2026-05-06", transport: t })).status).toBe("sent");
  });
});

describe("estimated tax reminders", () => {
  it("the IRS dates, moved off weekends, and the C corporation's December date", () => {
    expect(installments(2026, "sole_prop").map((i) => [i.due, i.through])).toEqual([
      ["2026-04-15", "2026-03-31"], ["2026-06-15", "2026-05-31"], ["2026-09-15", "2026-08-31"], ["2027-01-15", "2026-12-31"],
    ]);
    expect(installments(2027, "llc")[3].due).toBe("2028-01-17"); // Jan 15, 2028 is a Saturday
    expect(installments(2026, "c_corp")[3]).toMatchObject({ due: "2026-12-15", through: "2026-11-30" });
    expect(installmentDue("2026-04-07", null)).toBeNull();
    expect(installmentDue("2026-04-08", null)?.quarter).toBe(1);
    expect(installmentDue("2027-01-10", null)).toMatchObject({ year: 2026, quarter: 4 });
    expect(nextInstallment("2026-04-16", null)).toMatchObject({ quarter: 2, due: "2026-06-15" });
  });

  it("profit for the year so far, less mileage when it's on the P&L, at the chosen percentage", async () => {
    const expense = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Rent'`, [co])).rows[0].id;
    await createJournalEntry(me, co, { txnDate: "2026-02-15", lines: [{ accountId: expense, debitCents: 1000 }, { accountId: bank, creditCents: 1000 }] });
    const q1 = installments(2026, null)[0];
    // income through Mar 31: 10000 + 5000 (the April invoice isn't in yet); rent 1000
    let f = await estTaxFigures(me, co, q1, 25);
    expect(f).toMatchObject({ netIncomeCents: 9000, mileageCents: 0, profitCents: 9000, setAsideCents: 2250 });
    await addTrip(me, co, (await me.query<{ id: string }>(`select user_id as id from company_members where company_id = $1`, [co])).rows[0].id, { date: "2026-03-01", miles: 10, purpose: "business" });
    await savePlLayout(me, co, (await me.query<{ id: string }>(`select user_id as id from company_members where company_id = $1`, [co])).rows[0].id, { ...STANDARD_LAYOUT, mileage: true });
    f = await estTaxFigures(me, co, q1, 30);
    expect(f).toMatchObject({ mileageCents: 700, profitCents: 8300, setAsideCents: 2490 });
  });

  it("a week before each due date, once; off when turned off", async () => {
    await setEstTaxSettings(me, co, { enabled: true, percent: 30 });
    const ours = () => t.sent.filter((m) => m.subject.startsWith("Remind Books: "));
    expect(await runEstimatedTax(base, { now: at("2026-04-07"), transport: t })).toEqual({ sent: 0, failures: 0 });
    expect(await runEstimatedTax(base, { now: at("2026-04-08"), transport: t })).toEqual({ sent: 1, failures: 0 });
    const m = ours().at(-1)!;
    expect(m.to).toBe("hello@remind.example");
    expect(m.subject).toBe("Remind Books: first quarter estimated tax is due Apr 15, 2026");
    expect(m.text).toContain("Profit for Jan 1, 2026 to Mar 31, 2026: $83.00 (net income $90.00 less $7.00 for 10 miles of business driving).");
    expect(m.text).toContain("At 30%, that's about $24.90");
    await runEstimatedTax(base, { now: at("2026-04-15"), transport: t });
    expect(ours()).toHaveLength(1);
    await setEstTaxSettings(me, co, { enabled: false, percent: 30 });
    await runEstimatedTax(base, { now: at("2026-06-10"), transport: t });
    expect(ours()).toHaveLength(1);
    await expect(setEstTaxSettings(me, co, { enabled: true, percent: 90 })).rejects.toThrow(/At most 60%/);
  });
});
