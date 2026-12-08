import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createExpense } from "@/lib/services/purchases";
import { saveVendor } from "@/lib/services/purchases";
import { csv1099, summary1099, thresholdCents } from "@/lib/services/form-1099";

// The 1099 summary: check, cash and transfer payments count toward the 1099-NEC; card payments don't.

let base: BaseDb, me: Db, co: string;
const acct = async (name: string) => (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Ten99 Books", timezone: "America/New_York" });
});

describe("1099 summary", () => {
  it("counts bank payments, not card ones, against the year's threshold, and says what's missing", async () => {
    const bank = await acct("Checking");
    await me.query(`insert into accounts (company_id, name, account_type, detail_type) values ($1, 'Visa', 'credit_card', 'credit_card')`, [co]);
    const card = await acct("Visa");
    const labor = await acct("Contract labor");
    const big = await saveVendor(me, co, null, { displayName: "Big Contractor", track1099: true, address: { line1: "1 A St", city: "X", region: "IL", postal: "60000" } });
    const small = await saveVendor(me, co, null, { displayName: "Small Helper", track1099: true });
    await saveVendor(me, co, null, { displayName: "Not Tracked" });
    const pay = (v: string, from: string, cents: number, date: string) => createExpense(me, co, { payeeId: v, paymentAccountId: from, txnDate: date, lines: [{ kind: "category", accountId: labor, amountCents: cents }] });
    await pay(big, bank, 150000, "2026-03-01");
    await pay(big, bank, 60000, "2026-07-01");
    await pay(big, card, 900000, "2026-08-01");
    await pay(big, bank, 999999, "2025-12-31"); // last year
    await pay(small, bank, 70000, "2026-02-01");

    expect(thresholdCents(2025)).toBe(60000);
    const s = await summary1099(me, co, 2026);
    expect(s.rows.map((r) => [r.name, r.counted_cents, r.card_cents, r.needs_form, r.missing])).toEqual([
      ["Big Contractor", 210000, 900000, true, ["tax ID"]],
      ["Small Helper", 70000, 0, false, []],
    ]);
    expect((await summary1099(me, co, 2025)).rows[0]).toMatchObject({ counted_cents: 999999, needs_form: true });
    expect(csv1099(s, "Ten99 Books")).toContain("Big Contractor,,,2100.00,9000.00,Yes,tax ID");
  });
});
