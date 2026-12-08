import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createExpense } from "@/lib/services/purchases";
import { monthBounds, monthClose } from "@/lib/services/month-close";

// Closing the month: each check counts what's left, and the month is ready when the required ones pass.

let base: BaseDb, me: Db, co: string;
const acct = async (q: string) => (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and (name = $2 or system_role = $2)`, [co, q])).rows[0].id;
const check = async (key: string, month = "2026-11") => (await monthClose(me, co, month)).checks.find((c) => c.key === key)!;

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Close Books", timezone: "America/New_York" });
});

describe("month-end close", () => {
  it("knows a month's bounds", () => {
    expect(monthBounds("2026-02")).toEqual({ start: "2026-02-01", end: "2026-02-28" });
  });

  it("an empty month is ready; activity brings checks to do", async () => {
    expect((await monthClose(me, co, "2026-11")).ready).toBe(true);
    await createExpense(me, co, { txnDate: "2026-11-10", paymentAccountId: await acct("Checking"), lines: [{ kind: "category", accountId: await acct("uncategorized_expense"), amountCents: 4200 }] });
    const m = await monthClose(me, co, "2026-11");
    expect(m.ready).toBe(false);
    expect(await check("reconciled")).toMatchObject({ ok: false, count: 1 });
    expect((await check("reconciled")).detail).toContain("Checking");
    expect(await check("uncategorized")).toMatchObject({ ok: false, count: 1, cents: 4200 });
    expect(await check("uncategorized", "2026-10")).toMatchObject({ ok: true });
    expect(await check("drafts")).toMatchObject({ ok: true });
  });

  it("is closed once the closing date reaches the month's end", async () => {
    await base.query(`update companies set closing_date = '2026-11-30' where id = $1`, [co]);
    expect(await monthClose(me, co, "2026-11")).toMatchObject({ closed: true, closedThrough: "2026-11-30" });
    expect((await monthClose(me, co, "2026-12")).closed).toBe(false);
  });
});
