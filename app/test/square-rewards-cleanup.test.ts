import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { connectSquare } from "@/lib/services/square-feed";
import { cleanUpSquareRewards } from "@/lib/services/square-rewards-cleanup";
import { SquareError, SQUARE_SCOPES, withoutRewardsLine, type SquareApi, type SquareRewardsUndoApi } from "@/lib/banking/square";

const tok = { access: "tok", refresh: "r", expiresAt: "2099-01-01T00:00:00Z" };
let base: BaseDb, owner: Db, co: string, conn: string;

beforeAll(async () => {
  base = await freshDb();
  const me = await makeUser(base, "owner@example.test");
  owner = asUser(base, me);
  co = await createCompany(owner, { name: "Cones & Tea", timezone: "America/Chicago" });
  const money: SquareApi = {
    authorizeUrl: () => "", async exchange() { return { ...tok, merchantId: "M9" }; }, async refresh() { return tok; }, async revoke() {},
    async merchant() { return { id: "M9", name: "Cones", currency: "USD" }; }, async locations() { return []; },
    async payments() { return []; }, async refunds() { return []; }, async payouts() { return []; }, async payoutEntries() { return []; },
  };
  conn = await connectSquare(base, owner, co, "c", { startDate: "2026-12-01", target: "new", connectionId: null }, money);
});

describe("the rewards club is gone", () => {
  it("its tables are dropped and Square isn't asked for customers any more", async () => {
    expect((await base.query(`select to_regclass('public.rewards_members') as t`)).rows[0]).toEqual({ t: null });
    expect((await base.query(`select to_regclass('public.square_order_customers') as t`)).rows[0]).toEqual({ t: null });
    expect(SQUARE_SCOPES.some((s) => s.startsWith("CUSTOMERS"))).toBe(false);
  });

  it("takes the note line out and keeps the rest of the note", () => {
    expect(withoutRewardsLine("Rewards: 0 of 9 punches\nAllergic to nuts")).toBe("Allergic to nuts");
    expect(withoutRewardsLine("Rewards: 1 of 9 punches · 1 free treat ready")).toBe("");
    expect(withoutRewardsLine("Rewards club member (Levelstone)")).toBe("");
    expect(withoutRewardsLine("Likes mango\nRewards: 2 of 9 punches\n")).toBe("Likes mango");
    expect(withoutRewardsLine("No rewards here")).toBe("No rewards here");
  });

  it("cleans up Square once: note lines, the group and the field; gone ones count as done; failures retry", async () => {
    for (const [kind, ref] of [["note", "C-1"], ["note", "C-GONE"], ["note", "C-FAIL"], ["group", "G-1"], ["field", "levelstone_rewards"]])
      await base.query(`insert into square_rewards_cleanup (connection_id, kind, ref) values ($1,$2,$3)`, [conn, kind, ref]);
    const calls: string[] = [];
    const api: SquareRewardsUndoApi = {
      async refresh() { return tok; },
      async removeNoteLine(_t, id) {
        if (id === "C-GONE") throw new SquareError("NOT_FOUND", "gone", 404);
        if (id === "C-FAIL") throw new SquareError("INTERNAL", "try later", 500);
        calls.push(`note ${id}`);
      },
      async deleteGroup(_t, id) { calls.push(`group ${id}`); },
      async deleteField(_t, key) { calls.push(`field ${key}`); },
    };
    expect(await cleanUpSquareRewards(base, api)).toEqual({ done: 4, failures: 1 });
    expect(calls).toEqual(["note C-1", "group G-1", "field levelstone_rewards"]);
    expect((await base.query(`select ref, tries from square_rewards_cleanup`)).rows).toEqual([{ ref: "C-FAIL", tries: 1 }]);
    // the next run only tries what's left
    calls.length = 0;
    expect(await cleanUpSquareRewards(base, { ...api, async removeNoteLine(_t, id) { calls.push(`note ${id}`); } })).toEqual({ done: 1, failures: 0 });
    expect(calls).toEqual(["note C-FAIL"]);
    expect(await cleanUpSquareRewards(base, api)).toEqual({ done: 0, failures: 0 });
    // nobody signed in can read the list
    await expect(owner.query(`select * from square_rewards_cleanup`)).rejects.toThrow(/permission denied/);
  });
});
