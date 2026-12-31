import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation, setTransactionLocation } from "@/lib/services/locations";
import { saveItem } from "@/lib/services/sales";
import { createJournalEntry } from "@/lib/services/accounting";
import { saveOrder, setOrderStatus } from "@/lib/services/catering";
import { answerQuote, publicQuote, quoteLink, quoteState, sendQuote, stopQuote } from "@/lib/services/catering-quotes";
import { comingUp, copyToNextYear, eventSales, listEvents, nextYear, removeEvent, saveEvent } from "@/lib/services/local-events";

const mail = captureTransport();
let base: BaseDb, owner: Db, staff: Db, other: Db, me: string, co: string, walnut: string, park: string, social: string;

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  owner = asUser(base, me);
  co = await createCompany(owner, { name: "Cones & Tea", timezone: "America/Denver" });
  const staffId = await makeUser(base, "staff@example.test");
  staff = asUser(base, staffId);
  await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'staff')`, [co, staffId]);
  other = asUser(base, await makeUser(base, "stranger@example.test"));
  await createCompany(other, { name: "Elsewhere", timezone: "America/Chicago" });
  walnut = await saveLocation(owner, co, null, { name: "Walnut" });
  park = await saveLocation(owner, co, null, { name: "Park" });
  const income = (await base.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  social = await saveItem(owner, co, null, { itemType: "service", name: "Ice cream social", unitPriceCents: "600", incomeAccountId: income });
});

describe("catering quotes", () => {
  it("emails a link; the customer accepts; a change afterwards shows and can be accepted again", async () => {
    const id = await saveOrder(owner, co, me, null, {
      newCustomer: { name: "Jo Smith", email: "jo@example.test" }, locationId: walnut, title: "Smith birthday", eventDate: "2999-06-12", startTime: "14:30", guests: "40", deposit: "100",
      notes: "Gate code 1234", lines: [{ itemId: social, qty: 40, rate: "6.00" }],
    });
    const to = await sendQuote(owner, co, id, "https://books.example.test", mail);
    expect(to).toBe("jo@example.test");
    expect(mail.sent.at(-1)!.subject).toBe("Your quote from Cones & Tea: Smith birthday");
    const tok = mail.lastLink().split("/q/")[1];
    expect(tok).toMatch(/^[A-Za-z0-9_-]{30,}$/);
    expect((await quoteState(owner, co, id))!.sent_at).not.toBeNull();

    const q = (await publicQuote(base, tok))!;
    expect(q).toMatchObject({ business: "Cones & Tea", title: "Smith birthday", customer: "Jo Smith", start_time: "14:30", guests: 40, shop: "Walnut", total_cents: 24000, deposit_cents: 10000, answer: null, closed: null });
    expect(JSON.stringify(q)).not.toContain("Gate code");   // the order's own notes stay private

    await expect(answerQuote(base, tok, { answer: "accepted", name: " " })).rejects.toThrow(/Type your name/);
    expect(await answerQuote(base, tok, { answer: "accepted", name: "Jo Smith", note: "Can we add sprinkles?" })).toBe("accepted");
    expect(await quoteState(owner, co, id)).toMatchObject({ answer: "accepted", name: "Jo Smith", note: "Can we add sprinkles?", total_cents: 24000 });

    // the order changes: the page says so, and they can accept the new total
    await saveOrder(owner, co, me, id, { customerId: (await base.query<{ customer_id: string }>(`select customer_id from catering_orders where id = $1`, [id])).rows[0].customer_id, locationId: walnut, title: "Smith birthday", eventDate: "2999-06-12", deposit: "100", lines: [{ itemId: social, qty: 50, rate: "6" }] });
    expect(await publicQuote(base, tok)).toMatchObject({ total_cents: 30000, changed: true });
    await answerQuote(base, tok, { answer: "accepted", name: "Jo Smith" });
    expect(await publicQuote(base, tok)).toMatchObject({ changed: false });
    expect((await quoteState(owner, co, id))!.total_cents).toBe(30000);

    // sending again asks again, on the same link
    await sendQuote(owner, co, id, "https://books.example.test", mail);
    expect(mail.lastLink()).toContain(tok);
    expect((await quoteState(owner, co, id))!.answer).toBeNull();
    await answerQuote(base, tok, { answer: "declined", name: "Jo", note: "Too much" });
    expect((await quoteState(owner, co, id))!.answer).toBe("declined");

    // turned off, or cancelled
    await stopQuote(owner, co, id);
    expect(await publicQuote(base, tok)).toBeNull();
    const t2 = await quoteLink(owner, co, id);
    await setOrderStatus(owner, co, id, "cancelled");
    expect((await publicQuote(base, t2))!.closed).toBe("cancelled");
    await expect(answerQuote(base, t2, { answer: "accepted", name: "Jo" })).rejects.toThrow(/cancelled/);
    await expect(quoteLink(owner, co, id)).rejects.toThrow(/cancelled/);
  });

  it("needs something to charge, and an email to send to", async () => {
    const id = await saveOrder(owner, co, me, null, { newCustomer: { name: "No Email" }, title: "Walk-in party", eventDate: "2999-07-01", lines: [] });
    await expect(quoteLink(owner, co, id)).rejects.toThrow(/Add what you’re charging/);
    await saveOrder(owner, co, me, id, { customerId: (await base.query<{ customer_id: string }>(`select customer_id from catering_orders where id = $1`, [id])).rows[0].customer_id, title: "Walk-in party", eventDate: "2999-07-01", lines: [{ itemId: social, qty: 10, rate: "6" }] });
    await expect(sendQuote(owner, co, id, "https://x.test", mail)).rejects.toThrow(/no email address/);
    expect(await publicQuote(base, "not-a-token")).toBeNull();
  });
});

describe("events calendar", () => {
  it("keeps events, copies yearly ones onto the same weekdays, and shows the coming week", async () => {
    expect(nextYear("2026-08-08")).toBe("2027-08-07");   // a Saturday stays a Saturday
    expect(nextYear("2026-01-01")).toBe("2027-01-07");   // never lands in the same year
    const fair = await saveEvent(owner, co, null, { name: "Anaconda Days", startDate: "2026-08-08", endDate: "2026-08-09", locationId: walnut, kind: "fair", yearly: true });
    await saveEvent(owner, co, null, { name: "School's back", startDate: "2027-08-25", kind: "school" });
    await expect(saveEvent(owner, co, null, { name: "Bad", startDate: "2027-08-10", endDate: "2027-08-01" })).rejects.toThrow(/on or after/);
    await expect(saveEvent(staff, co, null, { name: "Mine", startDate: "2027-08-01" })).rejects.toThrow();
    const copy = await copyToNextYear(owner, co, fair);
    expect(await copyToNextYear(owner, co, fair)).toBe(copy);   // only once
    const next = (await listEvents(owner, co, { from: "2027-01-01", to: "2027-12-31" })).find((e) => e.id === copy)!;
    expect(next).toMatchObject({ name: "Anaconda Days", start_date: "2027-08-07", end_date: "2027-08-08", location: "Walnut", kind: "fair", yearly: true });
    // staff see what's coming up; another business sees nothing
    expect((await comingUp(staff, co, "2027-08-20")).map((e) => e.name)).toEqual(["School's back"]);
    expect(await listEvents(other, co, { from: "2026-01-01", to: "2027-12-31" })).toEqual([]);
    await removeEvent(owner, co, copy);
  });

  it("compares an event's sales with the same weekdays in the weeks before", async () => {
    const acct = async (type: string) => (await base.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = $2 order by name limit 1`, [co, type])).rows[0].id;
    const [income, bank] = [await acct("income"), await acct("bank")];
    const sale = async (d: string, cents: number, loc: string) => {
      const id = await createJournalEntry(owner, co, { txnDate: d, lines: [{ accountId: bank, debitCents: cents }, { accountId: income, creditCents: cents }] });
      await setTransactionLocation(owner, co, id, loc);
    };
    // eight Saturdays at $500 at Walnut, then the fair Saturday at $1,500; Park's sales don't count
    for (let i = 1; i <= 8; i++) await sale(new Date(Date.UTC(2026, 5, 13) - i * 7 * 86400000).toISOString().slice(0, 10), 50_000, walnut);
    await sale("2026-06-13", 150_000, walnut);
    await sale("2026-06-13", 99_000, park);
    const id = await saveEvent(owner, co, null, { name: "Flag Day parade", startDate: "2026-06-13", locationId: walnut });
    const e = (await listEvents(owner, co, { from: "2026-06-13", to: "2026-06-13" })).filter((x) => x.id === id);
    const s = (await eventSales(owner, co, e, "2026-12-30")).get(id)!;
    expect(s).toEqual({ sales_cents: 150_000, usual_cents: 50_000, vs_usual: 2, open_days: 1 });
    // an event that hasn't happened has no figures
    expect((await eventSales(owner, co, [{ ...e[0], start_date: "2999-01-01", end_date: "2999-01-01" }], "2026-12-30")).size).toBe(0);
  });
});
