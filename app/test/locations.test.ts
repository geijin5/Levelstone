import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createAccount } from "@/lib/services/accounting";
import { importStatement, addFromFeed } from "@/lib/services/banking";
import { guessMapping, parseCsv } from "@/lib/banking/parse";
import { connectSquare, syncSquare } from "@/lib/services/square-feed";
import { createInvoice } from "@/lib/services/transactions";
import { saveCustomer, saveItem } from "@/lib/services/sales";
import { profitAndLoss } from "@/lib/services/reports";
import { resolveOptions, runReport } from "@/lib/reports/run";
import {
  accountLocations, listLocations, locationChoices, mapSquareLocation, rereadSquareHistory, saveLocation, setAccountLocation, setLocationActive,
  setTransactionLocation, squareLocationMaps, tagAccountHistory,
} from "@/lib/services/locations";
import type { SquareApi, SquarePayment } from "@/lib/banking/square";

let base: BaseDb, db: Db, co: string;
let thrifty: string, millers: string, thriftyBank: string, millersBank: string, supplies: string, income: string, item: string, cust: string;
const usd = (amount: number) => ({ amount, currency: "USD" });

const csv = (accountId: string, date: string, desc: string, amount: string) => {
  const text = `Date,Description,Amount\n${date},${desc},${amount}\n`;
  return importStatement(db, co, { accountId, fileName: `${desc}.csv`, text, mapping: guessMapping(parseCsv(text)) });
};
const net = async (loc: { id: string; name: string } | null) => (await profitAndLoss(db, co, "2026-01-01", "2026-12-31", "accrual", undefined, loc)).netIncome;

function fakeSquare(payments: SquarePayment[]): SquareApi {
  return {
    authorizeUrl: () => "", exchange: async () => ({ access: "t", refresh: null, expiresAt: null, merchantId: "M9" }), refresh: async () => ({ access: "t", refresh: null, expiresAt: null }),
    revoke: async () => {}, merchant: async () => ({ id: "M9", name: "Two Shops", currency: "USD" }),
    locations: async () => [{ id: "LT", name: "Thrifty store" }, { id: "LM", name: "Workshop" }],
    payments: async (_t, loc) => payments.filter((p) => p.location_id === loc),
    refunds: async () => [], payouts: async () => [], payoutEntries: async () => [],
  };
}

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Two Shops", timezone: "America/Denver" });
  thriftyBank = await createAccount(db, co, { name: "Thrifty checking", accountType: "bank", detailType: "checking" });
  millersBank = await createAccount(db, co, { name: "Workz checking", accountType: "bank", detailType: "checking" });
  supplies = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Office supplies'`, [co])).rows[0].id;
  income = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Product sales'`, [co])).rows[0].id;
  item = await saveItem(db, co, null, { itemType: "service", name: "Repair", unitPriceCents: "5000", incomeAccountId: income });
  cust = await saveCustomer(db, co, null, { displayName: "Walk-in" });
});

describe("locations", () => {
  it("adds, renames and refuses a duplicate name", async () => {
    thrifty = await saveLocation(db, co, null, { name: "Thrifty" });
    millers = await saveLocation(db, co, null, { name: "Millers" });
    await saveLocation(db, co, millers, { name: "Miller's Workz" });
    await expect(saveLocation(db, co, null, { name: "thrifty" })).rejects.toThrow(/already a location/);
    expect((await listLocations(db, co)).map((l) => l.name)).toEqual(["Miller's Workz", "Thrifty"]);
  });

  it("tags what goes through a bank account that belongs to a location, and past lines on request", async () => {
    // a statement line added before the account had a location stays untagged
    const first = await csv(thriftyBank, "2026-03-01", "Paper", "-20.00");
    const line1 = (await db.query<{ id: string }>(`select id from bank_feed_txns where company_id = $1 and description = 'Paper'`, [co])).rows[0].id;
    expect(first).toBeTruthy();
    const t1 = await addFromFeed(db, co, line1, { splits: [{ accountId: supplies, amountCents: 2000 }] });
    expect((await db.query<{ location_id: string | null }>(`select location_id from transactions where id = $1`, [t1])).rows[0].location_id).toBeNull();

    await setAccountLocation(db, co, thriftyBank, thrifty);
    await setAccountLocation(db, co, millersBank, millers);
    await csv(thriftyBank, "2026-03-02", "Tape", "-30.00");
    const line2 = (await db.query<{ id: string }>(`select id from bank_feed_txns where company_id = $1 and description = 'Tape'`, [co])).rows[0].id;
    const t2 = await addFromFeed(db, co, line2, { splits: [{ accountId: supplies, amountCents: 3000 }] });
    expect((await db.query<{ location_id: string }>(`select location_id from transactions where id = $1`, [t2])).rows[0].location_id).toBe(thrifty);

    expect((await accountLocations(db, co)).find((a) => a.id === thriftyBank)?.untagged).toBe(1);
    expect(await tagAccountHistory(db, co, thriftyBank)).toBe(1);
    expect(await tagAccountHistory(db, co, thriftyBank)).toBe(0);
  });

  it("sets one transaction's location by hand, and offers active locations", async () => {
    const inv = await createInvoice(db, co, { customerId: cust, txnDate: "2026-04-01", dueDate: "2026-04-30", lines: [{ itemId: item, qty: "2", rateCents: "5000" }] });
    expect((await locationChoices(db, co, inv)).current).toBeNull();
    await setTransactionLocation(db, co, inv, millers);
    expect((await locationChoices(db, co, inv)).current).toBe(millers);
    await expect(setTransactionLocation(db, co, inv, "00000000-0000-4000-8000-000000000000")).rejects.toThrow(/Choose a location/);
  });

  it("splits the profit and loss by location; the parts add up to the whole", async () => {
    const all = await net(null);
    const t = await net({ id: thrifty, name: "Thrifty" });
    const m = await net({ id: millers, name: "Miller's Workz" });
    const none = await net({ id: "none", name: "No location" });
    expect([t, m]).toEqual([-5000, 10000]);
    expect(t + m + none).toBe(all);
    const ran = await runReport(db, { id: co, fiscal_year_start_month: 1 }, resolveOptions("profit-by-location", { preset: "custom", from: "2026-01-01", to: "2026-12-31" }, "2026-12-10", 1));
    if (ran?.kind !== "compare") throw new Error("expected a comparison");
    expect(ran.compare.columns).toEqual(["Miller's Workz", "Thrifty", "Total"]);
    expect(ran.compare.rows.find((r) => r.label === "Net income")?.cents).toEqual([10000, -5000, 5000]);
  });

  it("an inactive location keeps its transactions but leaves its accounts", async () => {
    await setLocationActive(db, co, millers, false);
    expect((await accountLocations(db, co)).find((a) => a.id === millersBank)?.location_id).toBeNull();
    expect((await listLocations(db, co, { includeInactive: true })).find((l) => l.id === millers)?.txns).toBe(1);
    await setLocationActive(db, co, millers, true);
  });

  it("maps Square locations: new lines come in tagged, older ones are found by reading again", async () => {
    const pay = (id: string, loc: string, cents: number): SquarePayment => ({ id, location_id: loc, created_at: "2026-11-10T18:00:00Z", status: "COMPLETED", source_type: "CARD", total_money: usd(cents), processing_fee: [{ amount_money: usd(30) }] });
    const payments = [pay("a", "LT", 1000), pay("b", "LM", 2000)];
    const api = fakeSquare(payments);
    const conn = await connectSquare(base, db, co, "c", { startDate: "2026-11-01", target: "new", connectionId: null }, api);
    // lines that came in before locations were kept
    await syncSquare(base, conn, api, new Date("2026-11-11T00:00:00Z"));
    await base.query(`update bank_feed_txns set source_location = null, location_id = null where company_id = $1 and payee_guess = 'Square'`, [co]);
    let maps = await squareLocationMaps(db, co);
    expect(maps[0].unplaced).toBe(4);
    expect(maps[0].seen.map((s) => s.name)).toEqual(["Thrifty store", "Workshop"]);

    await mapSquareLocation(db, co, conn, "LT", thrifty);
    await mapSquareLocation(db, co, conn, "LM", millers);
    await rereadSquareHistory(db, co, conn);
    await syncSquare(base, conn, api, new Date("2026-11-12T00:00:00Z"));
    maps = await squareLocationMaps(db, co);
    expect(maps[0].unplaced).toBe(0);
    const tagged = (await db.query<{ external_id: string; loc: string }>(
      `select f.external_id, l.name as loc from bank_feed_txns f join locations l on l.id = f.location_id where f.company_id = $1 and f.payee_guess = 'Square' order by external_id`, [co],
    )).rows.map((r) => `${r.external_id}=${r.loc}`);
    expect(tagged).toEqual(["square:fee:a=Thrifty", "square:fee:b=Miller's Workz", "square:pay:a=Thrifty", "square:pay:b=Miller's Workz"]);

    // a new sale arrives already tagged, and becomes a transaction with that location
    payments.push(pay("c", "LM", 4000));
    await syncSquare(base, conn, api, new Date("2026-11-13T00:00:00Z"));
    const line = (await db.query<{ id: string; location_id: string }>(`select id, location_id from bank_feed_txns where external_id = 'square:pay:c'`)).rows[0];
    expect(line.location_id).toBe(millers);
    const txn = await addFromFeed(db, co, line.id, { splits: [{ accountId: income, amountCents: 4000 }] });
    expect((await db.query<{ location_id: string }>(`select location_id from transactions where id = $1`, [txn])).rows[0].location_id).toBe(millers);
  });
});
