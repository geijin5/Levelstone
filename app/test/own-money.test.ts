import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { listAccounts } from "@/lib/services/lists";
import { createBill, createExpense, payBills, saveVendor, updatePurchase } from "@/lib/services/purchases";
import { updateBillPayment } from "@/lib/services/payment-edit";
import { voidTransaction } from "@/lib/services/accounting";
import { getTransaction } from "@/lib/services/transactions";
import { profitAndLoss } from "@/lib/services/reports";
import { isOwnMoney, ownMoneyAccount } from "@/lib/util/own-money";

// Paid for with the owner's own money: an expense, and money the owner put in. No bank balance moves.

let base: BaseDb, db: Db, co: string, vendor: string;
const id = async (name: string) => (await listAccounts(db, co)).find((a) => a.name === name)!.id;
const bal = async (name: string) => (await listAccounts(db, co)).find((a) => a.name === name)!.balance_cents + 0;
const line = async (amountCents: number) => [{ kind: "category" as const, accountId: await id("Utilities"), amountCents }];
const day = "2026-12-03";

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Own Money Books", timezone: "America/Denver" });
  vendor = await saveVendor(db, co, null, { displayName: "Phone Co" });
});

describe("paid with my own money", () => {
  it("is an expense and owner investment, and leaves the bank alone", async () => {
    const own = await id("Owner investment");
    const t = await createExpense(db, co, { payeeId: vendor, paymentAccountId: own, txnDate: day, lines: await line(60000) });
    expect(await getTransaction(db, co, t, day)).toMatchObject({ txn_type: "expense", account: "Owner investment", total_cents: 60000 });
    expect([await bal("Utilities"), await bal("Owner investment"), await bal("Checking")]).toEqual([60000, 60000, 0]);
    for (const basis of ["cash", "accrual"] as const) expect(JSON.stringify(await profitAndLoss(db, co, "2026-12-01", "2026-12-31", basis))).toContain("60000");
    await expect(createExpense(db, co, { paymentAccountId: own, txnDate: day, asCheck: true, lines: await line(100) })).rejects.toThrow(/Checks come from a bank/);
    await voidTransaction(db, co, t);
    expect([await bal("Utilities"), await bal("Owner investment")]).toEqual([0, 0]);
  });

  it("moves an expense, or a paid bill, that was put on the bank by mistake", async () => {
    const own = await id("Owner investment"), checking = await id("Checking");
    const e = await createExpense(db, co, { paymentAccountId: checking, txnDate: day, lines: await line(5000) });
    expect(await bal("Checking")).toBe(-5000);
    await updatePurchase(db, co, e, "expense", { paymentAccountId: own, txnDate: day, lines: await line(5000) });
    expect([await bal("Checking"), await bal("Owner investment")]).toEqual([0, 5000]);

    const bill = await createBill(db, co, { vendorId: vendor, txnDate: day, dueDate: day, lines: await line(70000) });
    const [pay] = await payBills(db, co, { paymentAccountId: checking, txnDate: day, bills: [{ billId: bill, payCents: 70000 }] });
    expect(await bal("Checking")).toBe(-70000);
    await updateBillPayment(db, co, pay, { paymentAccountId: own, txnDate: day, checkNo: "101", bills: [{ billId: bill, payCents: 70000 }] });
    expect([await bal("Checking"), await bal("Owner investment"), await bal("Accounts payable"), await bal("Utilities")]).toEqual([0, 75000, 0, 75000]);
    expect((await getTransaction(db, co, pay, day))!.doc_number).toBeNull();
    expect((await getTransaction(db, co, bill, day))!.balance_cents).toBe(0);
  });

  it("pays a bill that way from the start", async () => {
    const bill = await createBill(db, co, { vendorId: vendor, txnDate: day, dueDate: day, lines: await line(1200) });
    const before = await bal("Owner investment");
    await payBills(db, co, { paymentAccountId: await id("Owner investment"), txnDate: day, startingCheckNo: "5", bills: [{ billId: bill, payCents: 1200 }] });
    expect([await bal("Checking"), await bal("Owner investment") - before]).toEqual([0, 1200]);
  });

  it("only takes the account for money put in: not draws, retained earnings or opening balances", async () => {
    for (const name of ["Owner draws", "Retained earnings", "Opening balance equity", "Utilities"]) {
      await expect(createExpense(db, co, { paymentAccountId: await id(name), txnDate: day, lines: await line(100) })).rejects.toThrow(/Pay from a bank account/);
    }
    expect(ownMoneyAccount(await listAccounts(db, co))!.name).toBe("Owner investment");
    const eq = (name: string, detail_type = "Owner's equity") => ({ name, detail_type, account_type: "equity", system_role: null, is_active: true });
    expect(ownMoneyAccount([eq("Owner's equity"), eq("Owner contributions", "Owner contributions")])!.name).toBe("Owner contributions");
    expect(ownMoneyAccount([eq("Owner distributions"), eq("Common stock", "Common stock"), { ...eq("Owner investment"), is_active: false }])).toBeNull();
    expect(isOwnMoney({ ...eq("Owner investment"), account_type: "bank" })).toBe(false);
  });
});
