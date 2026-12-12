import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice } from "@/lib/services/transactions";
import { createExpense } from "@/lib/services/purchases";
import { saveLocation, setTransactionLocation } from "@/lib/services/locations";
import { lastWeek, runWeeklySummary, sendWeeklySummary, setWeeklySettings, weeklyFigures } from "@/lib/services/weekly-summary";

// 2026-12-07 is a Monday
const at = (day: string) => new Date(`${day}T15:00:00Z`);
let base: BaseDb, me: Db, co: string;
const mailer = captureTransport(); // one for the file: each provider id may be recorded once
const run = (day: string, transport = mailer) => runWeeklySummary(base, { now: at(day), transport, backoffMs: [] }).then((r) => ({ ...r, mail: transport.sent }));

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base, "owner@week.example"));
  co = await createCompany(me, { name: "Week & Sons", timezone: "America/New_York" });
  const acct = async (n: string) => (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, n])).rows[0].id;
  const item = await createItem(me, co, { name: "Work", type: "service", incomeAccountId: await acct("Service income") });
  const pat = await createContact(me, co, { kind: "customer", displayName: "Pat" });
  const sell = (txnDate: string, rateCents: string) => createInvoice(me, co, { customerId: pat, txnDate, dueDate: txnDate, lines: [{ itemId: item, qty: "1", rateCents }] });
  await sell("2026-11-25", "10000");           // the week before
  const a = await sell("2026-11-30", "20000"); // Monday
  await sell("2026-12-06", "5000");            // Sunday
  await sell("2026-12-07", "99900");           // this week: not counted
  await createExpense(me, co, { paymentAccountId: await acct("Checking"), txnDate: "2026-12-02", lines: [{ kind: "category", accountId: await acct("Meals"), amountCents: 3000 }] });
  const shop = await saveLocation(me, co, null, { name: "Downtown" });
  await setTransactionLocation(me, co, a, shop);
});

describe("weekly summary", () => {
  it("covers the last full Monday to Sunday", () => {
    for (const d of ["2026-12-07", "2026-12-09", "2026-12-13"]) expect(lastWeek(d)).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(lastWeek("2026-12-14")).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(lastWeek("2027-01-04")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
  });

  it("adds up the week, the week before, and each location", async () => {
    const f = await weeklyFigures(base, co, "2026-12-07");
    expect(f.week).toEqual({ income: 25000, net: 22000 });
    expect(f.before).toEqual({ income: 10000, net: 10000 });
    expect(f.locations).toEqual([{ name: "Downtown", income: 20000, before: 0 }, { name: "No location", income: 5000, before: 10000 }]);
    expect(f.cashCents).toBe(-3000);
    expect(f.todos.map((t) => t.key)).toContain("overdue");
  });

  it("is off until turned on, then goes once a week, with catching up", async () => {
    expect(await run("2026-12-07")).toMatchObject({ sent: 0, failures: 0 });
    await setWeeklySettings(me, co, { enabled: true });
    expect(await run("2026-12-10")).toMatchObject({ sent: 0 }); // Thursday: too late for last week
    const down = captureTransport(1);
    expect(await run("2026-12-07", down)).toMatchObject({ sent: 0, failures: 1 });
    const r = await run("2026-12-08"); // tried again the next day
    expect(r).toMatchObject({ sent: 1, failures: 0 });
    expect(r.mail[0].to).toBe("owner@week.example");
    expect(r.mail[0].text).toContain("Income: $250.00 ($150.00 more than the week before)");
    expect(r.mail[0].html).toContain("Week &amp; Sons");
    expect(await run("2026-12-09")).toMatchObject({ sent: 0 });
    expect(await run("2026-12-14")).toMatchObject({ sent: 1 });
    expect((await sendWeeklySummary(base, co, "2026-12-14", { manual: true, transport: mailer })).status).toBe("sent");
  });
});
