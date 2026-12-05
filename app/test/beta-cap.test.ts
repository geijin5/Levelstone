import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { BaseDb } from "@/lib/db/core";
import { createCompany } from "@/lib/services/company";
import { betaCap, betaPlaces } from "@/lib/beta";
import { asUser, freshDb, makeUser } from "./helpers";

// The free beta takes at most BETA_MAX_COMPANIES businesses (replica/launch/launch-plan.md).

let db: BaseDb;
const saved = process.env.BETA_MAX_COMPANIES;
const setCap = (v: string | undefined) => {
  if (v === undefined) delete process.env.BETA_MAX_COMPANIES;
  else process.env.BETA_MAX_COMPANIES = v;
};
const newBooks = async (name: string) => createCompany(asUser(db, await makeUser(db)), { name, timezone: "UTC" });
const taken = async () => Number((await db.query<{ n: number }>(`select count(*)::int n from companies`)).rows[0].n);

beforeAll(async () => {
  db = await freshDb();
});
afterEach(() => setCap(saved));

describe("beta cap", () => {
  it("reads the cap: 30 by default in the beta, a number, 0 to close, or none", () => {
    setCap(undefined);
    expect(betaCap()).toBe(30);
    setCap("5");
    expect(betaCap()).toBe(5);
    setCap("0");
    expect(betaCap()).toBe(0);
    setCap("none");
    expect(betaCap()).toBeNull();
    setCap("lots"); // a typo doesn't open the doors: it falls back to the default
    expect(betaCap()).toBe(30);
  });

  it("refuses new books once the cap is reached, with a plain message", async () => {
    setCap(String((await taken()) + 1));
    await newBooks("Last place");
    await expect(newBooks("One too many")).rejects.toThrow(/beta is full/);
    expect((await betaPlaces(db)).full).toBe(true);
  });

  it("the refused attempt leaves nothing behind", async () => {
    const before = await taken();
    setCap(String(before));
    const user = await makeUser(db);
    await expect(createCompany(asUser(db, user), { name: "Nope", timezone: "UTC" })).rejects.toThrow(/beta is full/);
    expect(await taken()).toBe(before);
    expect(Number((await db.query<{ n: number }>(`select count(*)::int n from company_members where user_id = $1`, [user])).rows[0].n)).toBe(0);
  });

  it("two people setting up at once can't both take the last place", async () => {
    setCap(String((await taken()) + 1));
    const results = await Promise.allSettled([newBooks("Racer A"), newBooks("Racer B")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("a deleted business frees its place", async () => {
    const n = await taken();
    setCap(String(n));
    await expect(newBooks("Waiting")).rejects.toThrow(/beta is full/);
    const victim = (await db.query<{ id: string }>(`select id from companies order by created_at desc limit 1`)).rows[0].id;
    await db.transaction(async (tx) => {
      await tx.query(`select set_config('app.erasing_company', $1, true), set_config('app.closing_override', 'on', true)`, [victim]);
      await tx.query(`delete from companies where id = $1`, [victim]);
    });
    await expect(newBooks("Got in")).resolves.toBeTruthy();
  });

  it("with no cap, anyone can set up books", async () => {
    setCap("0");
    expect((await betaPlaces(db)).full).toBe(true);
    setCap("none");
    expect(await betaPlaces(db)).toMatchObject({ cap: null, full: false });
    await expect(newBooks("Unlimited")).resolves.toBeTruthy();
  });
});
