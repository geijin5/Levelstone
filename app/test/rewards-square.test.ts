import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany, companyToday } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { connectSquare } from "@/lib/services/square-feed";
import { syncSquareStock } from "@/lib/services/stock-square";
import { joinRewards, rewardsProgram, saveProgram, setMemberPhone, turnOnRewards, findMembers, getMember } from "@/lib/services/rewards";
import { rewardsSquareState, rewardsText, syncAllRewardsSquare, syncRewardsSquare } from "@/lib/services/rewards-square";
import { normalizePhone, showPhone } from "@/lib/phone";
import { SquareError, withRewardsLine, type SquareApi, type SquareCustomer, type SquareCustomersApi, type SquareOrder, type SquareStockApi } from "@/lib/banking/square";

const mail = captureTransport();
let base: BaseDb, owner: Db, staff: Db, me: string, staffId: string, co: string, walnut: string, conn: string, token: string;
let made = 0;   // the pretend Square's new ids, unique across tests
const tok = { access: "tok", refresh: "r", expiresAt: "2099-01-01T00:00:00Z" };

/** a pretend Square customer directory */
function fakeCustomers(start: SquareCustomer[] = []) {
  const people = new Map(start.map((c) => [c.id, c]));
  const fields = new Map<string, string>();
  let defined = 0, scopes = false, groupsMade = 0;
  const inGroup = new Map<string, Set<string>>();
  const api: SquareCustomersApi = {
    async refresh() { return tok; },
    async get(_t, id) { return people.get(id) ?? null; },
    async findByPhone(_t, phone) { if (scopes) throw new SquareError("INSUFFICIENT_SCOPES", "no", 403); return [...people.values()].find((c) => c.phone_number === phone) ?? null; },
    async findByEmail(_t, email) { return [...people.values()].find((c) => c.email_address === email) ?? null; },
    async create(_t, c) { const p = { id: `C-NEW${++made}`, given_name: c.givenName, family_name: c.familyName ?? undefined, email_address: c.email ?? undefined, phone_number: c.phone ?? undefined }; people.set(p.id, p); return p; },
    async defineRewardsField() { if (scopes) throw new SquareError("INSUFFICIENT_SCOPES", "no", 403); defined++; },
    async setRewards(_t, id, text) { if (!people.has(id)) throw new SquareError("NOT_FOUND", "gone", 404); fields.set(id, text); },
    async setNoteLine(_t, id, line) { const c = people.get(id); if (!c) throw new SquareError("NOT_FOUND", "gone", 404); c.note = withRewardsLine(c.note ?? "", line); },
    async group(_t, name) { groupsMade++; return `G-${name}`; },
    async setInGroup(_t, id, g, on) { const set = inGroup.get(g) ?? new Set<string>(); if (on) set.add(id); else set.delete(id); inGroup.set(g, set); },
  };
  return { api, people, fields, inGroup, get groupsMade() { return groupsMade; }, get defined() { return defined; }, set scopes(v: boolean) { scopes = v; } };
}
const soon = (min = 1) => new Date(Date.now() + min * 60_000).toISOString();
const sale = (order: string, customer: string, a: { total?: number; discounts?: string[]; at?: string } = {}) => base.query(
  `insert into square_order_customers (company_id, connection_id, order_id, customer_id, location_id, closed_at, total_cents, discounts) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
  [co, conn, order, customer, walnut, a.at ?? soon(), a.total ?? 500, a.discounts ?? []]);
const member = async (email: string) => (await base.query<{ id: string; punches: number; free_waiting: number; square_customer_id: string | null; square_status: string | null; phone: string | null; birthday_used_year: number | null }>(
  `select id, punches, free_waiting, square_customer_id, square_status, phone, birthday_used_year from rewards_members where email = $1`, [email])).rows[0];
const join = (x: object, ip = "10.0.0.1") => joinRewards(base, { token, name: "Pat Lee", email: "pat@example.test", ...x }, ip, { transport: mail, backoffMs: [0, 0] });

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  owner = asUser(base, me);
  co = await createCompany(owner, { name: "Cones & Tea", timezone: "America/Chicago" });
  staffId = await makeUser(base, "counter@example.test");
  staff = asUser(base, staffId);
  await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'staff')`, [co, staffId]);
  walnut = await saveLocation(owner, co, null, { name: "Walnut" });
  const money: SquareApi = {
    authorizeUrl: () => "", async exchange() { return { ...tok, merchantId: "M9" }; }, async refresh() { return tok; }, async revoke() {},
    async merchant() { return { id: "M9", name: "Cones", currency: "USD" }; }, async locations() { return [{ id: "SQ-W", name: "Walnut" }]; },
    async payments() { return []; }, async refunds() { return []; }, async payouts() { return []; }, async payoutEntries() { return []; },
  };
  conn = await connectSquare(base, owner, co, "c", { startDate: "2026-12-01", target: "new", connectionId: null }, money);
  await base.query(`update bank_connections set location_map = $2 where id = $1`, [conn, JSON.stringify({ "SQ-W": walnut })]);
  await turnOnRewards(owner, co);
  await saveProgram(owner, co, { punchesNeeded: 3, reward: "a free scoop", birthdayEnabled: true, birthdayReward: "a kids cone" });
  token = (await rewardsProgram(owner, co))!.token;
});

describe("phone numbers", () => {
  it("reads US and international numbers", () => {
    expect(["(555) 234-5678", "555.234.5678", "1-555-234-5678", "+44 20 7946 0958", "234-5678", "055 234 5678", ""].map(normalizePhone))
      .toEqual(["+15552345678", "+15552345678", "+15552345678", "+442079460958", null, null, null]);
    expect(showPhone("+15552345678")).toBe("(555) 234-5678");
  });
  it("is taken at sign-up, but never put on a second card", async () => {
    await expect(join({ phone: "12" })).rejects.toThrow(/mobile number like/);
    await join({ phone: "(555) 234-5678", birthMonth: "7", birthDay: "10" });
    await join({ name: "Sam", email: "sam@example.test", phone: "555-234-5678" }, "10.0.0.2");
    expect([(await member("pat@example.test")).phone, (await member("sam@example.test")).phone]).toEqual(["+15552345678", null]);
    // the counter adds Sam's own number, and can find either by number
    const sam = (await member("sam@example.test")).id;
    await expect(setMemberPhone(staff, co, sam, "555-234-5678")).rejects.toThrow(/Another card/);
    expect(await setMemberPhone(staff, co, sam, "555 300 1000")).toBe("+15553001000");
    expect((await findMembers(staff, co, "300-1000")).map((m) => m.name)).toEqual(["Sam"]);
  });
});

describe("rewards on the Square register", () => {
  it("writes what the register shows", () => {
    const p = { punches_needed: 9, reward: "a free scoop", birthday_enabled: true, birthday_reward: "a kids cone", timezone: "UTC" };
    expect(rewardsText({ punches: 6, free_waiting: 0, birth_month: null, birth_day: null, birthday_used_year: null }, p, "2027-03-01")).toBe("6 of 9 punches");
    expect(rewardsText({ punches: 2, free_waiting: 1, birth_month: 3, birth_day: 3, birthday_used_year: null }, p, "2027-03-01"))
      .toBe("2 of 9 punches · 1 free treat ready (a free scoop): add the Rewards discount · birthday treat ready until Mar 10 (a kids cone): add the Birthday discount");
  });

  it("finds each member in Square by phone or email, or adds them, and writes their rewards once", async () => {
    const sq = fakeCustomers([{ id: "C-PAT", given_name: "Pat", phone_number: "+15552345678" }]);
    const r = await syncRewardsSquare(base, conn, { api: sq.api });
    expect(r).toEqual({ linked: 1, created: 1, joined: 0, written: 2, punches: 0, treats: 0 });
    expect(sq.defined).toBe(1);
    expect((await member("pat@example.test")).square_customer_id).toBe("C-PAT");
    expect(sq.people.get("C-NEW1")).toMatchObject({ given_name: "Sam", email_address: "sam@example.test", phone_number: "+15553001000" });
    expect(sq.fields.get("C-PAT")).toBe("0 of 3 punches");
    // nothing changed: nothing written, and the field isn't made again
    expect(await syncRewardsSquare(base, conn, { api: sq.api })).toEqual({ linked: 0, created: 0, joined: 0, written: 0, punches: 0, treats: 0 });
    expect(sq.defined).toBe(1);
    expect(await rewardsSquareState(owner, co)).toMatchObject({ on: true, members: 2, linked: 2, with_phone: 2, connection: { needs_sign_in: false } });
    expect((await getMember(owner, co, (await member("pat@example.test")).id, "2027-01-01", me))).toMatchObject({ square_linked: true, square_status: "0 of 3 punches" });
  });

  it("punches for Square sales after joining, and the Rewards and Birthday discounts use the treats, each sale once", async () => {
    const sq = fakeCustomers([{ id: "C-PAT", phone_number: "+15552345678" }, { id: "C-NEW1", email_address: "sam@example.test" }]);
    await sale("O-OLD", "C-PAT", { at: "2026-01-01T12:00:00Z" });   // before Pat joined
    await sale("O-1", "C-PAT");
    await sale("O-2", "C-PAT", { at: soon(2) });
    await sale("O-FREE", "C-PAT", { total: 0, at: soon(3) });            // all discounted: no punch
    expect(await syncRewardsSquare(base, conn, { api: sq.api })).toMatchObject({ punches: 2, treats: 0, written: 1 });
    expect(await member("pat@example.test")).toMatchObject({ punches: 2, free_waiting: 0 });
    await sale("O-3", "C-PAT", { at: soon(4) });
    await syncRewardsSquare(base, conn, { api: sq.api });
    expect(await member("pat@example.test")).toMatchObject({ punches: 0, free_waiting: 1 });
    expect(sq.fields.get("C-PAT")).toMatch(/^0 of 3 punches · 1 free treat ready/);
    await sale("O-4", "C-PAT", { discounts: ["Rewards free treat"], total: 300, at: soon(5) });
    expect(await syncRewardsSquare(base, conn, { api: sq.api })).toMatchObject({ punches: 1, treats: 1 });
    expect(await member("pat@example.test")).toMatchObject({ punches: 1, free_waiting: 0 });
    // a second Rewards discount with no treat waiting does nothing, and a sale read twice counts once
    await base.query(`update square_order_customers set done_at = null where order_id = 'O-4'`);
    expect(await syncRewardsSquare(base, conn, { api: sq.api })).toMatchObject({ punches: 0, treats: 0 });
  });

  it("uses the birthday treat from a Birthday discount, in the birthday window", async () => {
    const today = companyToday({ timezone: "America/Chicago" });
    await base.query(`update rewards_members set birth_month = $2, birth_day = $3 where email = $1`, ["sam@example.test", Number(today.slice(5, 7)), Number(today.slice(8, 10))]);
    const sq = fakeCustomers([{ id: "C-NEW1", email_address: "sam@example.test" }]);
    await sale("O-B1", "C-NEW1", { discounts: ["Birthday"], total: 0, at: soon(6) });
    expect(await syncRewardsSquare(base, conn, { api: sq.api })).toMatchObject({ treats: 1, punches: 0 });
    expect((await member("sam@example.test")).birthday_used_year).toBe(Number(today.slice(0, 4)));
    await sale("O-B2", "C-NEW1", { discounts: ["Birthday"], at: soon(7) });
    expect(await syncRewardsSquare(base, conn, { api: sq.api })).toMatchObject({ treats: 0, punches: 1 });
  });

  it("links a customer the cashier added in Square, when they join with the same number", async () => {
    await join({ name: "Lee", email: "lee@example.test", phone: "(555) 777-0000" }, "10.0.0.3");
    const sq = fakeCustomers([{ id: "C-REG", given_name: "Lee", phone_number: "+15557770000" }]);
    await sale("O-L1", "C-REG", { at: soon(8) });
    expect(await syncRewardsSquare(base, conn, { api: sq.api })).toMatchObject({ linked: 1, created: 0, punches: 1 });
    expect(await member("lee@example.test")).toMatchObject({ square_customer_id: "C-REG", punches: 1 });
  });

  it("asks for a new Square sign-in when customers weren't allowed, and finds a deleted customer again", async () => {
    const sq = fakeCustomers([{ id: "C-REG", phone_number: "+15557770000" }]);
    await base.query(`update bank_connections set rewards_field_at = null where id = $1`, [conn]);
    sq.scopes = true;
    expect(await syncRewardsSquare(base, conn, { api: sq.api })).toMatchObject({ skipped: "needs_scopes" });
    expect((await rewardsSquareState(owner, co)).connection).toMatchObject({ needs_sign_in: true });
    expect(await syncAllRewardsSquare(base, { api: sq.api })).toEqual({ written: 0, punches: 0, failures: 0 });   // skipped until then
    // signing in to Square again clears it, and the 15-minute sync picks the account up again
    sq.scopes = false;
    const again: SquareApi = {
      authorizeUrl: () => "", async exchange() { return { ...tok, merchantId: "M9" }; }, async refresh() { return tok; }, async revoke() {},
      async merchant() { return { id: "M9", name: "Cones", currency: "USD" }; }, async locations() { return []; },
      async payments() { return []; }, async refunds() { return []; }, async payouts() { return []; }, async payoutEntries() { return []; },
    };
    await connectSquare(base, owner, co, "c2", { startDate: "2026-12-01", target: "new", connectionId: conn }, again);
    expect((await rewardsSquareState(owner, co)).connection).toMatchObject({ needs_sign_in: false });
    expect((await syncAllRewardsSquare(base, { api: sq.api })).failures).toBe(0);
    expect(sq.defined).toBeGreaterThan(0);
    // Pat's customer was deleted in Square: unlinked, then found or added again
    await base.query(`update rewards_members set square_status = 'old' where email = 'pat@example.test'`);
    await syncRewardsSquare(base, conn, { api: sq.api });
    expect((await member("pat@example.test")).square_customer_id).toBeNull();
    await syncRewardsSquare(base, conn, { api: sq.api });
    expect((await member("pat@example.test")).square_customer_id).toMatch(/^C-NEW/);
    expect((await rewardsSquareState(owner, co)).connection).toMatchObject({ needs_sign_in: false });
  });

  it("puts the rewards in the customer's note and the treat-ready group, keeping the rest of the note", async () => {
    expect(withRewardsLine("", "1 of 3 punches")).toBe("Rewards: 1 of 3 punches");
    expect(withRewardsLine("Rewards: 0 of 3 punches\nLikes mango\n", "1 of 3 punches")).toBe("Rewards: 1 of 3 punches\nLikes mango");
    expect(withRewardsLine("Rewards club member (Levelstone)", "2 of 3 punches")).toBe("Rewards: 2 of 3 punches");
    await base.query(`update bank_connections set rewards_group_id = null where id = $1`, [conn]);
    const sq = fakeCustomers([{ id: "C-NOTE", given_name: "Noa", email_address: "noa@example.test", note: "Allergic to nuts" }]);
    await join({ name: "Noa Field", email: "noa@example.test" }, "10.0.0.7");
    await syncRewardsSquare(base, conn, { api: sq.api });
    expect(sq.people.get("C-NOTE")!.note).toBe("Rewards: 0 of 3 punches\nAllergic to nuts");
    expect(sq.inGroup.get("G-Rewards: treat ready")?.has("C-NOTE") ?? false).toBe(false);
    // a free treat waiting: in the group; used: out again. The group is made once
    await base.query(`update rewards_members set free_waiting = 1 where email = 'noa@example.test'`);
    await syncRewardsSquare(base, conn, { api: sq.api });
    expect(sq.people.get("C-NOTE")!.note).toMatch(/^Rewards: 0 of 3 punches · 1 free treat ready/);
    expect(sq.inGroup.get("G-Rewards: treat ready")!.has("C-NOTE")).toBe(true);
    await base.query(`update rewards_members set free_waiting = 0 where email = 'noa@example.test'`);
    await syncRewardsSquare(base, conn, { api: sq.api });
    expect(sq.inGroup.get("G-Rewards: treat ready")!.has("C-NOTE")).toBe(false);
    expect(sq.groupsMade).toBe(1);
  });

  it("signs up customers added to a Square sale, when switched on, and a later sign-up fills in their card", async () => {
    const sq = fakeCustomers([{ id: "C-WALK", given_name: "Robin", family_name: "Gray", phone_number: "+15558889999" }, { id: "C-MAIL", given_name: "Kai", email_address: "kai@example.test" }]);
    await sale("O-W0", "C-WALK", { at: soon(9) });
    // off: nothing joins
    expect(await syncRewardsSquare(base, conn, { api: sq.api })).toMatchObject({ joined: 0, punches: 0 });
    await base.query(`update rewards_programs set square_auto_join = true, square_auto_join_since = now() + interval '9 minutes 30 seconds' where company_id = $1`, [co]);
    await sale("O-W1", "C-WALK", { at: soon(10) });
    await sale("O-K1", "C-MAIL", { at: soon(11) });
    const before = mail.sent.length;
    expect(await syncRewardsSquare(base, conn, { api: sq.api, transport: mail, backoffMs: [0, 0] })).toMatchObject({ joined: 2, punches: 2 });
    const robin = (await base.query<{ id: string; name: string; email: string | null; phone: string; punches: number; square_customer_id: string }>(
      `select id, name, email, phone, punches, square_customer_id from rewards_members where phone = '+15558889999'`)).rows[0];
    expect(robin).toMatchObject({ name: "Robin Gray", email: null, punches: 1, square_customer_id: "C-WALK" });
    expect(mail.sent.slice(before).map((m) => [m.to, m.subject])).toEqual([["kai@example.test", "Your Cones & Tea rewards card"]]);
    // the earlier sale, from before it was switched on, never counts
    await base.query(`update square_order_customers set done_at = null where order_id = 'O-W0'`);
    await syncRewardsSquare(base, conn, { api: sq.api });
    expect((await member("kai@example.test")).punches).toBe(1);
    expect((await base.query<{ punches: number }>(`select punches from rewards_members where id = $1`, [robin.id])).rows[0].punches).toBe(1);

    // Robin signs up from the QR code with the same number: the same card, now with an email and birthday
    const r = await join({ name: "Robin Gray", email: "robin@example.test", phone: "555-888-9999", birthMonth: "5", birthDay: "2" }, "10.0.0.9");
    expect(r.status).toBe("joined");
    const after = (await base.query<{ id: string; email: string; birth_month: number; punches: number }>(`select id, email, birth_month, punches from rewards_members where phone = '+15558889999'`)).rows;
    expect(after).toEqual([{ id: robin.id, email: "robin@example.test", birth_month: 5, punches: 1 }]);
    expect((await findMembers(staff, co, "Robin")).length).toBe(1);
  });

  it("the stock sync keeps each Square sale's customer, total and discounts for the rewards", async () => {
    const orders: SquareOrder[] = [{ id: "SQO-1", location_id: "SQ-W", closed_at: "2026-12-20T18:00:00Z", customer_id: "C-PAT", total_money: { amount: 650, currency: "USD" }, discounts: [{ name: "Rewards" }], line_items: [] },
      { id: "SQO-2", location_id: "SQ-W", closed_at: "2026-12-20T19:00:00Z", line_items: [] }];
    const api: SquareStockApi = { async refresh() { return tok; }, async locations() { return [{ id: "SQ-W", name: "Walnut" }]; }, async catalog() { return []; },
      async orders(_t, _l, b, e) { return orders.filter((o) => o.closed_at! >= b && o.closed_at! < e); } };
    await syncSquareStock(base, conn, api, new Date("2026-12-21T00:00:00Z"));
    expect((await base.query(`select order_id, customer_id, total_cents::int as t, discounts, location_id = $1 as here from square_order_customers where order_id like 'SQO-%'`, [walnut])).rows)
      .toEqual([{ order_id: "SQO-1", customer_id: "C-PAT", t: 650, discounts: ["Rewards"], here: true }]);
  });
});
