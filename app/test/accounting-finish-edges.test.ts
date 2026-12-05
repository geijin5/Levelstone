import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveCustomer, saveItem } from "@/lib/services/sales";
import { createPayment } from "@/lib/services/transactions";
import { customerOpeningBalance } from "@/lib/services/opening-balances";
import { profitAndLoss } from "@/lib/services/reports";
import { registerEdits, saveRegisterRow } from "@/lib/services/register-edit";

// /replica-test, accounting finishing: edges of opening balances and the in-place register.
let base: BaseDb;
let db: Db;
let co: string;
const acct = async (name: string, c = co, d = db) => (await d.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [c, name])).rows[0].id;

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Edge Ledger", timezone: "America/Chicago" });
});

describe("opening balances: edges", () => {
  it("collecting an opening balance isn't income on the cash-basis P&L either", async () => {
    const cid = await db.transaction(async (tx) => {
      const cid = await saveCustomer(tx, co, null, { displayName: "Paid Old Debt" });
      await customerOpeningBalance(tx, co, cid, { amountCents: 40000, asOf: "2025-12-31" });
      return cid;
    });
    const inv = (await db.query<{ id: string }>(`select id from transactions where contact_id = $1`, [cid])).rows[0].id;
    await createPayment(db, co, { customerId: cid, txnDate: "2026-02-01", depositToAccountId: await acct("Checking"), amountCents: 40000, applications: [{ invoiceId: inv, amountCents: 40000 }] });
    for (const basis of ["accrual", "cash"] as const) {
      const pl = await profitAndLoss(db, co, "2026-01-01", "2026-12-31", basis);
      expect(pl.netIncome, basis).toBe(0);
    }
  });

  it("the Opening balance product can be renamed (it keeps posting to Opening balance equity)", async () => {
    const item = (await db.query<{ id: string; income_account_id: string }>(`select id, income_account_id from items where company_id = $1 and name = 'Opening balance'`, [co])).rows[0];
    await saveItem(db, co, item.id, { itemType: "service", name: "Balance from old books", incomeAccountId: item.income_account_id });
    expect((await db.query<{ name: string }>(`select name from items where id = $1`, [item.id])).rows[0].name).toBe("Balance from old books");
  });

  it("an existing product called Opening balance that posts to income is left alone", async () => {
    const u = asUser(base, await makeUser(base));
    const c2 = await createCompany(u, { name: "Clash Co", timezone: "America/Chicago" });
    await saveItem(u, c2, null, { itemType: "service", name: "Opening balance", incomeAccountId: await acct("Service income", c2, u) });
    await u.transaction(async (tx) => {
      const cid = await saveCustomer(tx, c2, null, { displayName: "Clash Customer" });
      await customerOpeningBalance(tx, c2, cid, { amountCents: 100, asOf: "2026-01-01" });
    });
    const items = (await u.query<{ name: string; type: string }>(
      `select i.name, a.account_type as type from items i join accounts a on a.id = i.income_account_id where i.company_id = $1 order by i.name`, [c2])).rows;
    expect(items).toEqual([{ name: "Opening balance", type: "income" }, { name: "Opening balance (starting books)", type: "equity" }]);
  });
});

describe("register in place: edges", () => {
  it("another company's account or transaction gets nothing", async () => {
    const mine = await saveRegisterRow(db, co, await acct("Checking"), null, { date: "2026-11-01", otherAccountId: await acct("Rent"), decreaseCents: 100 });
    const u = asUser(base, await makeUser(base));
    const c2 = await createCompany(u, { name: "Other Books", timezone: "America/Chicago" });
    expect(await registerEdits(u, c2, await acct("Checking", c2, u), [mine])).toEqual({});
    await expect(saveRegisterRow(u, c2, await acct("Checking", c2, u), mine, { date: "2026-11-01", otherAccountId: await acct("Rent", c2, u), decreaseCents: 5 })).rejects.toThrow(/can't be changed here/);
    await expect(saveRegisterRow(u, c2, await acct("Checking"), null, { date: "2026-11-01", otherAccountId: await acct("Rent", c2, u), decreaseCents: 5 })).rejects.toThrow(/no longer exists/);
    expect(Number((await db.query<{ t: string }>(`select total_cents t from transactions where id = $1`, [mine])).rows[0].t)).toBe(100);
  });

  it("a transfer can't be pointed at an income account from the register", async () => {
    const [checking, savings, income] = [await acct("Checking"), await acct("Savings"), await acct("Service income")];
    const id = await saveRegisterRow(db, co, checking, null, { date: "2026-11-02", otherAccountId: savings, decreaseCents: 100 });
    const e = (await registerEdits(db, co, checking, [id]))[id];
    await expect(saveRegisterRow(db, co, checking, id, { date: "2026-11-02", otherAccountId: income, decreaseCents: 100 }, undefined, e.version)).rejects.toThrow(/bank, card, asset/);
  });

  it("a voided row isn't editable in place", async () => {
    const checking = await acct("Checking");
    const id = await saveRegisterRow(db, co, checking, null, { date: "2026-11-03", otherAccountId: await acct("Rent"), decreaseCents: 100 });
    const { voidTransaction } = await import("@/lib/services/accounting");
    await voidTransaction(db, co, id);
    expect(await registerEdits(db, co, checking, [id])).toEqual({});
  });

  it("a 60-character name and memo with emoji and accents round-trip", async () => {
    const checking = await acct("Checking");
    const name = "Ćurić Zoë Søndergaard 🍰 Catering and Events of the Valley Ltd".slice(0, 60);
    const vendor = (await db.query<{ id: string }>(`insert into contacts (company_id, kind, display_name) values ($1,'vendor',$2) returning id`, [co, name])).rows[0].id;
    const memo = "Café crème 🍰 — déjà vu ".repeat(5).trim();
    const id = await saveRegisterRow(db, co, checking, null, { date: "2026-11-04", payeeId: vendor, otherAccountId: await acct("Meals"), memo, decreaseCents: 1234 });
    expect((await registerEdits(db, co, checking, [id]))[id]).toMatchObject({ payeeId: vendor, memo });
  });
});
