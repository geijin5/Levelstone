import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact } from "@/lib/services/lists";
import { createBill } from "@/lib/services/purchases";
import { createJournalEntry } from "@/lib/services/accounting";
import { saveAgency } from "@/lib/services/sales-tax";
import { setEstTaxSettings } from "@/lib/services/estimated-tax";
import { saveFixedCost } from "@/lib/services/money-plans";
import { ownerPay, savePaySettings } from "@/lib/services/owner-pay";
import { markPrinted, priceMenu, saveMenuItems, saveMenuSettings } from "@/lib/services/price-menu";
import { alertPrefs, confirmSms, notify, removeSms, saveAlertPrefs, smsBody, startSmsCheck, testAlert } from "@/lib/services/alerts";
import { normalizePhone } from "@/lib/sms/send";
import type { SmsSend } from "@/lib/sms/send";

let base: BaseDb, owner: Db, staff: Db, me: string, staffId: string, co: string;
const acct = async (name: string) => (await base.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const bank = async () => (await base.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'bank' order by name limit 1`, [co])).rows[0].id;

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  owner = asUser(base, me);
  co = await createCompany(owner, { name: "Cones & Tea", timezone: "America/Denver" });
  await setEstTaxSettings(owner, co, { enabled: false, percent: 25 });
  staffId = await makeUser(base, "staff@example.test");
  staff = asUser(base, staffId);
  await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'staff')`, [co, staffId]);
});

describe("owner pay planner", () => {
  it("takes what has to stay in the bank off the balance", async () => {
    const b = await bank(), income = (await base.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'income' limit 1`, [co])).rows[0].id;
    // $20,000 in the bank, of which $600 is sales tax collected
    await createJournalEntry(owner, co, { txnDate: "2026-12-01", lines: [{ accountId: b, debitCents: 2_000_000 }, { accountId: income, creditCents: 2_000_000 }] });
    await saveAgency(owner, co, null, { name: "State DOR", frequency: "quarterly", startDate: "2026-01-01" });
    const taxAcct = (await base.query<{ id: string }>(`select liability_account_id as id from tax_agencies where company_id = $1`, [co])).rows[0].id;
    await createJournalEntry(owner, co, { txnDate: "2026-12-02", lines: [{ accountId: income, debitCents: 60_000 }, { accountId: taxAcct, creditCents: 60_000 }] });
    // a $1,500 bill due in two weeks; one due in two months doesn't count
    const v = await createContact(owner, co, { kind: "vendor", displayName: "Dairy" });
    await createBill(owner, co, { vendorId: v, txnDate: "2026-12-10", dueDate: "2026-12-20", lines: [{ kind: "category", accountId: await acct("Office supplies"), amountCents: 150_000 }] });
    await createBill(owner, co, { vendorId: v, txnDate: "2026-12-10", dueDate: "2027-02-20", lines: [{ kind: "category", accountId: await acct("Office supplies"), amountCents: 99_000 }] });
    // $800 already paid to the owner this month
    await createJournalEntry(owner, co, { txnDate: "2026-12-05", lines: [{ accountId: await acct("Owner draws"), debitCents: 80_000 }, { accountId: b, creditCents: 80_000 }] });

    let p = await ownerPay(owner, co, "2026-12-10");
    expect(p).toMatchObject({ cash_cents: 1_920_000, sales_tax_cents: 60_000, paid_this_month_cents: 80_000, cushion_cents: 0, has_costs: false, off_season_cents: 0 });
    expect(p.out.cents).toBe(150_000);
    expect(p.safe_cents).toBe(1_920_000 - 150_000 - 60_000);

    // a $2,000-a-month rent: the cushion starts at a month of it, and the slow months need some
    await saveFixedCost(owner, co, null, { name: "Rent", monthly: "2000" });
    p = await ownerPay(owner, co, "2026-12-10");
    expect(p).toMatchObject({ cushion_cents: 200_000, cushion_suggested_cents: 200_000, cushion_set: false, has_costs: true });
    expect(p.off_season_cents).toBeGreaterThan(0);
    expect(p.safe_cents).toBe(1_920_000 - 150_000 - 60_000 - p.off_season_cents - 200_000);
    await savePaySettings(owner, co, { cushion: "500", countOwed: true });
    expect((await ownerPay(owner, co, "2026-12-10")).cushion_cents).toBe(50_000);
    await expect(savePaySettings(staff, co, { cushion: "1" })).rejects.toThrow();
    await expect(savePaySettings(owner, co, { cushion: "lots" })).rejects.toThrow(/amount/);
  });
});

describe("price menu", () => {
  it("lists Square's items with their sizes, in the owner's sections and order, and notices new prices", async () => {
    const conn = (await base.query<{ id: string }>(`insert into bank_connections (company_id, provider, institution_name, external_item_id) values ($1,'square','Square','m-1') returning id`, [co])).rows[0].id;
    const cat = (id: string, kind: string, name: string, option: string | null, cents: number | null) => base.query(
      `insert into stock_square_catalog (company_id, connection_id, object_id, kind, name, option_name, price_cents) values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (connection_id, object_id) do update set price_cents = $7`, [co, conn, id, kind, name, option, cents]);
    await cat("v1", "variation", "Soft serve", "Small", 350);
    await cat("v2", "variation", "Soft serve", "Large", 550);
    await cat("v3", "variation", "Loaded tea", null, 600);
    await cat("v4", "variation", "Gift card", null, null);         // no price: left off
    await cat("m1", "modifier", "Sprinkles", "Toppings", 50);

    let m = await priceMenu(owner, co);
    expect(m.connected).toBe(true);
    expect(m.items.map((i) => [i.name, i.section, i.shown])).toEqual([["Soft serve", "Menu", true], ["Loaded tea", "Menu", true], ["Sprinkles", "Toppings", false]].sort((a, b) => String(a[1]).localeCompare(String(b[1])) || String(a[0]).localeCompare(String(b[0]))));
    expect(m.items.find((i) => i.name === "Soft serve")!.prices).toEqual([{ option: "Small", cents: 350 }, { option: "Large", cents: 550 }]);
    expect(m.sections.map((s) => s.name)).toEqual(["Menu"]);   // add-ons start hidden

    await saveMenuItems(owner, co, [
      { name: "Soft serve", section: "Ice cream", shown: true },
      { name: "Loaded tea", section: "Loaded tea", shown: true },
      { name: "Sprinkles", section: "Add-ons", shown: true },
    ]);
    await saveMenuSettings(owner, co, { title: "Our menu", footer: "Thank you!", layout: "sign" });
    m = await priceMenu(owner, co);
    expect(m).toMatchObject({ title: "Our menu", footer: "Thank you!", layout: "sign", never_printed: true, changes: [] });
    expect(m.sections.map((s) => [s.name, s.items.map((i) => i.name)])).toEqual([["Ice cream", ["Soft serve"]], ["Loaded tea", ["Loaded tea"]], ["Add-ons", ["Sprinkles"]]]);

    // printed; then Square's large goes up, the tea leaves, and a new item arrives
    await markPrinted(owner, co);
    expect((await priceMenu(owner, co)).changes).toEqual([]);
    await cat("v2", "variation", "Soft serve", "Large", 600);
    await base.query(`delete from stock_square_catalog where object_id = 'v3'`);
    await cat("v5", "variation", "Sundae", null, 700);
    m = await priceMenu(owner, co);
    expect(m.changes).toEqual([
      { name: "Loaded tea", option: null, was: 600, now: null },
      { name: "Soft serve", option: "Large", was: 550, now: 600 },
      { name: "Sundae", option: null, was: null, now: 700 },
    ]);
    expect(m.items.find((i) => i.name === "Sundae")).toMatchObject({ is_new: true, shown: true, section: "Menu" });
    await markPrinted(owner, co);
    expect((await priceMenu(owner, co)).changes).toEqual([]);
    await expect(saveMenuItems(staff, co, [{ name: "Sundae", section: "x", shown: false }])).rejects.toThrow();
    await expect(saveMenuItems(owner, co, [{ name: "Sundae", section: " ", shown: true }])).rejects.toThrow(/section/);
  });
});

describe("text message alerts", () => {
  const texts: { to: string; body: string }[] = [];
  let answer: Awaited<ReturnType<SmsSend>> = { result: "ok" };
  const sms: SmsSend = async (to, body) => { texts.push({ to, body }); return answer; };
  const lastCode = () => texts.at(-1)!.body.match(/\b(\d{6})\b/)![1];

  it("reads phone numbers typed any way", () => {
    expect(normalizePhone("(406) 555-0100")).toBe("+14065550100");
    expect(normalizePhone("1-406-555-0100")).toBe("+14065550100");
    expect(normalizePhone("+44 20 7946 0958")).toBe("+442079460958");
    expect(normalizePhone("555-0100")).toBeNull();
    expect(normalizePhone("(106) 555-0100")).toBeNull();
  });

  it("checks the number with a code before texting alerts to it", async () => {
    await expect(startSmsCheck(base, co, me, "12", { sms })).rejects.toThrow(/phone number like/);
    expect(await startSmsCheck(base, co, me, "(406) 555-0100", { sms })).toBe("•••-•••-0100");
    expect(texts.at(-1)!.to).toBe("+14065550100");
    expect((await alertPrefs(owner, co, me)).sms).toMatchObject({ phone: "•••-•••-0100", verified: false, waiting: true });
    // not on until the code is right; turning it on by hand does nothing
    await saveAlertPrefs(owner, co, me, { byEmail: false, byPush: false, soldOut: true, runningLow: false, readings: true, bySms: true });
    expect((await alertPrefs(owner, co, me)).bySms).toBe(false);
    await expect(confirmSms(owner, co, me, "000000" === lastCode() ? "111111" : "000000")).rejects.toThrow(/isn’t right/);
    await confirmSms(owner, co, me, lastCode());
    const prefs = await alertPrefs(owner, co, me);
    expect(prefs).toMatchObject({ bySms: true, sms: { verified: true, waiting: false } });

    // an alert goes by text, short, with the link
    texts.length = 0;
    const r = await notify(base, co, "sold_out", { title: "Cookie dough is out at Walnut", lines: ["Cookie dough is out at Walnut"], href: "/stock/shopping" }, { sms });
    expect(r.texts).toBe(1);
    expect(texts[0].body).toMatch(/^Cones & Tea: Cookie dough is out at Walnut\n.*\/stock\/shopping$/);
    // the test reaches them too
    expect((await testAlert(base, co, me, { sms })).texts).toBe(1);

    // they replied STOP: texts turn off rather than failing every time
    answer = { result: "stopped" };
    await notify(base, co, "sold_out", { title: "Vanilla is out", lines: ["Vanilla is out"], href: "/stock" }, { sms });
    expect((await alertPrefs(owner, co, me)).bySms).toBe(false);
    answer = { result: "ok" };
    await removeSms(owner, co, me);
    expect((await alertPrefs(owner, co, me)).sms.phone).toBeNull();
  });

  it("gives up on a code after five wrong tries", async () => {
    await startSmsCheck(base, co, staffId, "406 555 0199", { sms });
    const right = lastCode(), wrong = right === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++) await expect(confirmSms(staff, co, staffId, wrong)).rejects.toThrow(/isn’t right/);
    await expect(confirmSms(staff, co, staffId, right)).rejects.toThrow(/Too many/);
    // and a number that can't get texts is refused when setting up
    answer = { result: "bad_number" };
    await expect(startSmsCheck(base, co, staffId, "406 555 0198", { sms })).rejects.toThrow(/can’t get text/);
    answer = { result: "ok" };
  });

  it("keeps a text short", () => {
    const b = smsBody("Shop", "12 items are out", Array.from({ length: 12 }, (_, i) => `A very long item name number ${i} is out at the Walnut shop`), "https://x.test/stock");
    const [text, link] = b.split("\n");
    expect(text.length).toBeLessThanOrEqual(230);
    expect(link).toBe("https://x.test/stock");
  });
});
