import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createAccount } from "@/lib/services/accounting";
import { addFromFeed, importStatement } from "@/lib/services/banking";
import { guessMapping, parseCsv } from "@/lib/banking/parse";
import { connectSquare, syncSquare } from "@/lib/services/square-feed";
import { matchPayoutDeposit, recordPayout, squarePayouts } from "@/lib/services/square-payouts";
import type { SquareApi, SquarePayment, SquarePayout, SquarePayoutEntry } from "@/lib/banking/square";

const usd = (amount: number) => ({ amount, currency: "USD" });
let base: BaseDb, db: Db, co: string, checking: string, conn: string;
const data = { payments: [] as SquarePayment[], payouts: [] as SquarePayout[], entries: {} as Record<string, SquarePayoutEntry[]> };
const api: SquareApi = {
  authorizeUrl: () => "", exchange: async () => ({ access: "t", refresh: null, expiresAt: null, merchantId: "MP" }), refresh: async () => ({ access: "t", refresh: null, expiresAt: null }),
  revoke: async () => {}, merchant: async () => ({ id: "MP", name: "Thrift", currency: "USD" }),
  locations: async () => [{ id: "L1", name: "Shop" }],
  payments: async () => data.payments, refunds: async () => [], payouts: async () => data.payouts,
  payoutEntries: async (_t, id) => data.entries[id] ?? [],
};
const sale = (id: string, day: string, cents: number, fee: number): SquarePayment =>
  ({ id, created_at: `2026-11-${day}T18:00:00Z`, status: "COMPLETED", source_type: "CARD", total_money: usd(cents), processing_fee: [{ amount_money: usd(fee) }] });
const charge = (pay: string, net: number): SquarePayoutEntry => ({ id: `e-${pay}`, type: "CHARGE", net_amount_money: usd(net), type_charge_details: { payment_id: pay } });
const statement = (date: string, desc: string, amount: string) => {
  const text = `Date,Description,Amount\n${date},${desc},${amount}\n`;
  return importStatement(db, co, { accountId: checking, fileName: `${desc}-${date}.csv`, text, mapping: guessMapping(parseCsv(text)) });
};
const row = async (n: number) => (await squarePayouts(db, co))[0].payouts.find((p) => p.cents === n)!;

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Thrift", timezone: "America/Denver" });
  checking = await createAccount(db, co, { name: "Main checking", accountType: "bank", detailType: "checking" });
  conn = await connectSquare(base, db, co, "c", { startDate: "2026-11-01", target: "new", connectionId: null }, api);
});

describe("Square payouts", () => {
  it("knows which sales and fees each payout paid out, and what's still waiting", async () => {
    data.payments = [sale("a", "02", 1000, 30), sale("b", "02", 2000, 60), sale("c", "05", 500, 15), sale("d", "09", 700, 20)];
    // payout 1 is sales a and b, less fees; payout 2 is sale c plus a $1.00 adjustment
    data.payouts = [
      { id: "P1", created_at: "2026-11-03T08:00:00Z", arrival_date: "2026-11-04", status: "PAID", amount_money: usd(2910) },
      { id: "P2", created_at: "2026-11-06T08:00:00Z", arrival_date: "2026-11-07", status: "PAID", amount_money: usd(585) },
    ];
    data.entries = { P1: [charge("a", 970), charge("b", 1940)], P2: [charge("c", 485), { id: "adj", type: "ADJUSTMENT", net_amount_money: usd(100) }] };
    await syncSquare(base, conn, api, new Date("2026-11-10T12:00:00Z"));
    const [s] = await squarePayouts(db, co);
    expect(s.payouts.map((p) => p.cents)).toEqual([585, 2910]);
    expect(await row(2910)).toMatchObject({ read: true, sales: { count: 2, cents: 3000 }, fees: -90, other: 0, state: "no_deposit" });
    expect(await row(585)).toMatchObject({ sales: { count: 1, cents: 500 }, fees: -15, other: 100 });
    // sale d (and its fee) came after the last payout: the next one brings it
    expect(s.waiting).toMatchObject({ count: 2, cents: 680 });
    expect(s.unexplained.count).toBe(0);
    expect(s.unread).toBe(0);
  });

  it("finds the deposit at the bank and records the payout as a transfer, settling both lines", async () => {
    await statement("2026-11-04", "SQUARE INC 6 Activities", "29.10");
    expect((await row(2910)).state).toBe("deposit_found");
    const p = await row(2910);
    const t = await recordPayout(db, co, p.lineId, p.deposit!.accountId);
    const after = await row(2910);
    expect(after).toMatchObject({ state: "matched", transferId: t, deposit: { account: "Main checking" } });
    await expect(recordPayout(db, co, p.lineId, checking)).rejects.toThrow(/already in the books/);
  });

  it("warns when the deposit was added as income, which counts the sales twice", async () => {
    await statement("2026-11-07", "SQUARE INC deposit", "5.85");
    const line = (await db.query<{ id: string }>(`select id from bank_feed_txns where description = 'SQUARE INC deposit'`)).rows[0].id;
    const sales = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Sales'`, [co])).rows[0]?.id
      ?? (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'income' limit 1`, [co])).rows[0].id;
    await addFromFeed(db, co, line, { splits: [{ accountId: sales, amountCents: 585 }] });
    expect(await row(585)).toMatchObject({ state: "counted_as_income", deposit: { lineId: line } });
  });

  it("matches a deposit that arrives after the payout was recorded", async () => {
    data.payments.push(sale("e", "12", 1000, 30));
    data.payouts.push({ id: "P3", created_at: "2026-11-13T08:00:00Z", arrival_date: "2026-11-14", status: "PAID", amount_money: usd(970) });
    data.entries.P3 = [charge("e", 970)];
    await syncSquare(base, conn, api, new Date("2026-11-15T12:00:00Z"));
    const p = await row(970);
    await recordPayout(db, co, p.lineId, checking);
    expect((await row(970)).state).toBe("recorded");
    await statement("2026-11-15", "SQUARE INC 1 Activity", "9.70");
    // the import's own suggestion may settle it; if not, the page offers to
    let r = await row(970);
    if (r.state === "recorded") {
      expect(r.deposit?.transactionId).toBeNull();
      await matchPayoutDeposit(db, co, r.deposit!.lineId, r.transferId!);
      r = await row(970);
    }
    expect(r.state).toBe("matched");
  });

  it("sales older than the last payout that no payout paid out are called out", async () => {
    // a sale before payout 3, missing from every payout's list
    data.payments.push(sale("x", "08", 4000, 120));
    await syncSquare(base, conn, api, new Date("2026-11-16T12:00:00Z"));
    const [s] = await squarePayouts(db, co);
    expect(s.unexplained.cents).toBe(4000 - 120 + 700 - 20);
  });
});
