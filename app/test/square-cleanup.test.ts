import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice, createPayment } from "@/lib/services/transactions";
import { addFromFeed, ensureBankAccount, importStatement, listFeed } from "@/lib/services/banking";
import { guessMapping, parseCsv } from "@/lib/banking/parse";
import { runBalanceFix, runCleanup, runPayoutTransfers, runRefile, runSquareLoans, statementBalances } from "@/lib/maintenance/square-cleanup";

/**
 * The books this was written for, small: the Square feed and the Square balance's statement in
 * "Square" (here Checking), plus Square Checking's statement uploaded there too, all filed: payout
 * batches as sales, transfers between the two as owner draws and owner investment.
 */
let base: BaseDb;
let db: Db;
let co: string;
let square: string;
const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0]?.id;
const total = async (name: string) => Number((await db.query<{ n: number }>(`select coalesce(sum(l.debit_cents - l.credit_cents), 0)::bigint n from ledger_entries l join accounts a on a.id = l.account_id where a.company_id = $1 and a.name = $2`, [co, name])).rows[0].n);
const csv = (text: string, fileName: string) => importStatement(db, co, { accountId: square, fileName, text, mapping: guessMapping(parseCsv(text)) });
const file = async (accountId: string, desc: string, category: string) => {
  const l = (await listFeed(db, co, { accountId, tab: "for_review" })).find((x) => x.description === desc)!;
  await addFromFeed(db, co, l.id, { splits: [{ accountId: (await acct(category))!, amountCents: Math.abs(l.amount_cents) }] });
};
const NL = String.fromCharCode(10);
const opts = { account: "Checking", moveFile: "all-activity.csv", to: "Square Checking" };

async function build(name: string) {
  process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-sqclean-"));
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name, timezone: "America/Chicago" });
  square = (await acct("Checking"))!;
  const bank = await db.transaction((tx) => ensureBankAccount(tx, co, square));
  for (const [id, cents, desc] of [["square:pay:a", 2000, "Square sale #A"], ["square:fee:a", -60, "Square processing fee on sale #A"], ["square:pay:b", 1000, "Square sale #B"]] as const) {
    await base.query(`insert into bank_feed_txns (company_id, bank_account_id, external_id, posted_date, amount_cents, description, payee_guess) values ($1,$2,$3,'2026-07-02',$4,$5,'Square')`, [co, bank.id, id, cents, desc]);
  }
  await file(square, "Square sale #A", "Product sales");
  await file(square, "Square sale #B", "Product sales");
  await file(square, "Square processing fee on sale #A", "Bank and card fees");
  await csv(`Date,Details,Amount\n7/3/26,2 Activities,$29.40\n7/4/26,Transfer out,-$29.40\n7/3/26,Google Workspace,-$8.40`, "all-activity (1).csv");
  await csv(`Date,Details,Amount\n7/4/26,Transfer in,$29.40\n7/5/26,Walmart,-$18.93\n7/6/26,MASTERCARD 0144,-$7.59
7/7/26,3 Activities,$36.66`, "all-activity.csv");
  // filed as they were on the real books (the batch is suggested as a duplicate now, but was filed before that existed)
  for (const [d, c] of [["2 Activities", "Product sales"], ["Transfer out", "Owner draws"], ["Google Workspace", "Software and subscriptions"], ["Transfer in", "Owner investment"], ["Walmart", "Office supplies"], ["MASTERCARD 0144", "Owner draws"], ["3 Activities", "Product sales"]]) await file(square, d, c);
}

beforeAll(() => build("Square Books"));

describe("runCleanup", () => {
  it("a dry run reports every step and changes nothing", async () => {
    const lines: string[] = [];
    const r = await runCleanup(base, { ...opts, apply: false }, (l) => lines.push(l));
    expect(r.applied).toBe(false);
    const out = lines.join("\n");
    expect(out).toContain('1. Made a bank account "Square Checking"');
    expect(out).toContain("2. Moved 4 lines of all-activity.csv from Checking to Square Checking");
    expect(out).toContain("3. Checking: removed 1 duplicates: 1 Square payout batches ($29.40)");
    expect(out).toContain("4. Checking: recorded 1 transfers: 1 with Square Checking");
    expect(out).toContain("4. Square Checking: no transfers to record");
    expect(out).toContain("5. Filed 3 moved lines the way they were filed before; 0 wait in For review in Square Checking");
    expect(out).toMatch(/Product sales\s+down \$29\.40/);
    expect(out).toMatch(/Owner draws\s+down \$29\.40/);
    expect(out).toMatch(/Owner investment\s+down \$29\.40/);
    expect(out).toMatch(/Net profit, all time\s+down \$29\.40/);
    expect(out).toContain("Dry run");
    expect(await acct("Square Checking")).toBeUndefined();
    expect(await total("Product sales")).toBe(-(2000 + 1000 + 2940 + 3666));
    expect(await total("Owner investment")).toBe(-2940);
  });

  it("--apply makes those changes: sales counted once, no owner money for the transfer, earlier filing kept", async () => {
    const lines: string[] = [];
    expect((await runCleanup(base, { ...opts, apply: true }, (l) => lines.push(l))).applied).toBe(true);
    const checking = (await acct("Square Checking"))!;
    expect(await total("Product sales")).toBe(-3000 - 3666); // the payout into Square Checking is still a sale here
    expect(await total("Owner investment")).toBe(0);
    expect(await total("Owner draws")).toBe(759);
    expect(await total("Office supplies")).toBe(1893);
    expect(await total("Software and subscriptions")).toBe(840);
    expect(await total("Square Checking")).toBe(2940 - 1893 - 759 + 3666);
    expect(await listFeed(db, co, { accountId: checking, tab: "for_review" })).toEqual([]);
    expect((await listFeed(db, co, { accountId: square, tab: "categorized" })).find((l) => l.description === "Transfer out")?.txn_type).toBe("transfer");
    expect((await listFeed(db, co, { accountId: square, tab: "excluded" })).map((l) => l.description)).toEqual(["2 Activities"]);
  });

  it("Square payouts into Square Checking become transfers from Square: sales counted once, Checking's balance unchanged", async () => {
    const before = { square: await total("Checking"), checking: await total("Square Checking") };
    const lines: string[] = [];
    await runPayoutTransfers(base, { payoutsIn: "Square Checking", from: "Checking", apply: false }, (l) => lines.push(l));
    expect(lines.join(NL)).toContain("Recorded 1 of them as transfers from Checking ($36.66)");
    expect(lines.join(NL)).toMatch(/Product sales\s+down \$36\.66/);
    expect(await total("Product sales")).toBe(-3000 - 3666);
    await runPayoutTransfers(base, { payoutsIn: "Square Checking", from: "Checking", apply: true }, () => {});
    expect(await total("Product sales")).toBe(-3000);
    expect(await total("Square Checking")).toBe(before.checking);
    expect(await total("Checking")).toBe(before.square - 3666);
    const again: string[] = [];
    await runPayoutTransfers(base, { payoutsIn: "Square Checking", from: "Checking", apply: true }, (l) => again.push(l));
    expect(again.join(NL)).toContain("1 are already transfers from Checking");
  });

  it("refuses when the file isn't there, before changing anything", async () => {
    await expect(runCleanup(base, { ...opts, apply: true }, () => {})).rejects.toThrow(/No file named "all-activity.csv" has lines in Checking/);
  });
});

describe("splitting the other statement out of the feed's account too (Downtown), after the first run", () => {
  beforeAll(async () => {
    await build("Two Locations");
    await runCleanup(base, { ...opts, apply: true }, () => {});
  });

  it("renames, brings back the excluded batches, moves the file, re-pairs the transfer and records payouts from Square everywhere", async () => {
    const lines: string[] = [];
    await runCleanup(base, {
      account: "Checking", moveFile: "all-activity (1).csv", to: "Downtown", apply: true,
      renames: [{ from: "Square Checking", to: "Food Truck" }], restoreExcluded: true, payoutsFrom: "Checking",
    }, (l) => lines.push(l));
    const out = lines.join(NL);
    expect(out).toContain(`0. Renamed "Square Checking" to "Food Truck"`);
    expect(out).toContain("2. Brought back 1 excluded lines of all-activity (1).csv");
    expect(out).toContain("2. Moved 3 lines of all-activity (1).csv from Checking to Downtown");
    expect(out).toContain("4. Downtown: recorded 1 transfers: 1 with Food Truck");
    expect(out).toContain("6. Food Truck: 1 Square payouts; recorded 1 as transfers from Checking ($36.66)");
    expect(out).toContain("6. Downtown: 1 Square payouts; recorded 1 as transfers from Checking ($29.40)");
    expect(out).toContain("For review afterwards: nothing");

    expect(await acct("Square Checking")).toBeUndefined();
    // sales once, from the feed; each location's balance is its own statement's
    expect(await total("Product sales")).toBe(-3000);
    expect(await total("Downtown")).toBe(2940 - 2940 - 840);
    expect(await total("Food Truck")).toBe(2940 - 1893 - 759 + 3666);
    expect(await total("Software and subscriptions")).toBe(840);
    expect(await total("Owner investment")).toBe(0);
    expect(await total("Owner draws")).toBe(759);
    // the feed's account holds the feed, and the payouts leaving it
    expect(await total("Checking")).toBe(2940 - 2940 - 3666);
    const downtown = (await acct("Downtown"))!;
    expect((await listFeed(db, co, { accountId: downtown, tab: "categorized" })).map((l) => [l.description, l.txn_type]).sort()).toEqual([
      ["2 Activities", "transfer"], ["Google Workspace", "expense"], ["Transfer out", "transfer"],
    ]);
  });
});

describe("matching an account's balance to its statement (Downtown's opening balance and a re-upload)", () => {
  // newest first, as Square writes it: $25.00 was there before the first line; it ends at $0.00
  const full = ['"Date","Details","Amount","Balance"', '"1/5/26","Coffee","-$115.00","$0.00"', '"1/3/26","Transfer in","$40.00","$115.00"', '"1/2/26","Transfer in","$40.00","$75.00"', '"1/1/26","Transfer in","$10.00","$35.00"'];
  let downtown: string;

  beforeAll(async () => {
    await build("Downtown Books");
    // a clean account: build() fills Checking with the Square case
    downtown = (await acct("Savings"))!;
    square = downtown;
    // the first upload missed the 1/3 line (it went to another account's lines then)
    await csv([full[0], full[1], full[3], full[4]].join(NL), "downtown.csv");
    for (const d of ["Coffee", "Transfer in", "Transfer in"]) await file(downtown, d, d === "Coffee" ? "Meals" : "Owner investment");
  });

  it("reads the statement oldest first", () => {
    const r = statementBalances(full.join(NL));
    expect([r[0], r[r.length - 1]]).toEqual([{ date: "2026-01-01", cents: 1000, balance: 3500 }, { date: "2026-01-05", cents: -11500, balance: 0 }]);
  });

  it("re-uploading the same statement doesn't flag its own look-alike lines as duplicates", async () => {
    expect(await csv(full.join(NL), "downtown.csv")).toMatchObject({ added: 1, duplicates: 3 });
    const fresh = (await listFeed(db, co, { accountId: downtown, tab: "for_review" }));
    expect(fresh.map((l) => [l.description, l.posted_date])).toEqual([["Transfer in", "2026-01-03"]]);
    expect(fresh[0].suggestion?.kind).not.toBe("duplicate");
  });

  it("restores a line wrongly excluded that way, enters the opening balance, and the account matches the statement", async () => {
    // as it happened before the fix: the re-uploaded line was suggested as a duplicate and excluded
    const line = (await listFeed(db, co, { accountId: downtown, tab: "for_review" }))[0];
    const earlier = (await listFeed(db, co, { accountId: downtown, tab: "categorized" })).find((l) => l.posted_date === "2026-01-02")!;
    await base.query(`update bank_feed_txns set status = 'excluded', suggestion = $2 where id = $1`, [line.id, JSON.stringify({ kind: "duplicate", lineId: earlier.id, label: "x" })]);
    expect(await total("Savings")).toBe(1000 + 4000 - 11500);

    const dry: string[] = [];
    await runBalanceFix(base, { account: "Savings", file: "downtown.csv", apply: false }, (l) => dry.push(l));
    expect(dry.join(NL)).toContain("They match.");
    expect(await total("Savings")).toBe(1000 + 4000 - 11500);

    const out: string[] = [];
    await runBalanceFix(base, { account: "Savings", file: "downtown.csv", apply: true }, (l) => out.push(l));
    expect(out.join(NL)).toContain("1. Restored 1 lines excluded as duplicates of an earlier upload of downtown.csv; filed 1 by their suggestions");
    expect(out.join(NL)).toContain("2. Entered an opening balance of $25.00 on 2025-12-31");
    expect(out.join(NL)).toContain("3. Savings in the books: $0.00. The statement's last balance (2026-01-05): $0.00. They match.");
    expect(await total("Savings")).toBe(0);
    expect(await total("Opening balance equity")).toBe(-2500);

    // running it again changes nothing
    const again: string[] = [];
    await runBalanceFix(base, { account: "Savings", file: "downtown.csv", apply: true }, (l) => again.push(l));
    expect(again.join(NL)).toContain("already in the books");
    expect(await total("Savings")).toBe(0);
  });
});

describe("Square Loans: borrowed money, and repayments Square keeps from sales", () => {
  let location: string;
  beforeAll(async () => {
    process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-sqloan-"));
    base = await freshDb();
    db = asUser(base, await makeUser(base));
    co = await createCompany(db, { name: "Loan Books", timezone: "America/Chicago" });
    square = (await acct("Checking"))!;
    location = (await acct("Savings"))!;
    const bank = await db.transaction((tx) => ensureBankAccount(tx, co, square));
    for (const [id, cents, desc] of [["square:pay:a", 2000, "Square sale #A"], ["square:fee:a", -60, "Square processing fee on sale #A"], ["square:pay:b", 1000, "Square sale #B"]] as const) {
      await base.query(`insert into bank_feed_txns (company_id, bank_account_id, external_id, posted_date, amount_cents, description, payee_guess) values ($1,$2,$3,'2026-07-02',$4,$5,'Square')`, [co, bank.id, id, cents, desc]);
      await file(square, desc, id.includes("fee") ? "Bank and card fees" : "Product sales");
    }
    // the loan came in July and was filed as income; Square kept $4.40 of July's $36.90 net sales (the payout has the invoice's card sale too)
    await importStatement(db, co, { accountId: location, fileName: "downtown.csv", text: `Date,Details,Amount
7/1/26,Square Loan,$4.00
7/3/26,2 Activities,$32.50`, mapping: guessMapping(parseCsv(`Date,Details,Amount
7/1/26,Square Loan,$4.00`)) });
    await file(location, "Square Loan", "Uncategorized income");
    await file(location, "2 Activities", "Checking");
    // an invoice paid by card through Square: the payment was recorded into Square, and the feed has the sale too
    const cust = await createContact(db, co, { kind: "customer", displayName: "Corner Cafe" });
    const item = await createItem(db, co, { name: "Repair", type: "service", unitPriceCents: 750, incomeAccountId: (await acct("Service income"))! });
    const inv = await createInvoice(db, co, { customerId: cust, txnDate: "2026-07-01", dueDate: "2026-07-31", lines: [{ itemId: item, qty: "1", rateCents: "750" }] });
    await createPayment(db, co, { customerId: cust, txnDate: "2026-07-02", depositToAccountId: square, amountCents: 750, applications: [{ invoiceId: inv, amountCents: 750 }] });
    await base.query(`insert into bank_feed_txns (company_id, bank_account_id, external_id, posted_date, amount_cents, description, payee_guess) values ($1,$2,'square:pay:c','2026-07-03',750,'Square sale #C','Square')`, [co, bank.id]);
    await file(square, "Square sale #C", "Product sales");
  });

  it("files the loan as borrowed money, records repayments and the fee, and empties the Square account", async () => {
    expect(await total("Checking")).toBe(440 + 750); // the invoice payment and its feed sale both put $7.50 in
    const dry: string[] = [];
    await runSquareLoans(base, { feed: "Checking", apply: false }, (l) => dry.push(l));
    expect(await total("Uncategorized income")).toBe(-400);

    const out: string[] = [];
    await runSquareLoans(base, { feed: "Checking", apply: true }, (l) => out.push(l));
    expect(out).toEqual(dry.map((l) => l.replace("DRY RUN (nothing is saved)", "APPLYING")).filter((l) => !l.startsWith("Dry run")).concat("Done. The changes are saved.").filter((l, i, a) => l !== "" || a[i + 1] !== undefined));
    const text = out.join(NL);
    expect(text).toContain("1. 2026-07-01 $4.00 into Savings: was Uncategorized income, now borrowed money (Square Loan)");
    expect(text).toContain("1. The 2026-07-02 customer payment of $7.50 into Checking is the feed's 2026-07-03 sale: matched them, so it's counted once");
    expect(text).toContain("2. Recorded 1 monthly repayments (2026-07 to 2026-07): $4.40 kept from sales = $4.00 of loan repaid + $0.40 fee (10.0% of $4.00 borrowed)");
    expect(text).toContain("3. Checking in the books now: $0.00");
    expect(text).not.toContain("Not from the feed");
    expect(await total("Checking")).toBe(0);
    expect(await total("Square Loan")).toBe(0);
    expect(await total("Square Loan fees")).toBe(40);
    expect(await total("Uncategorized income")).toBe(0);
    expect(await total("Product sales")).toBe(-3000);
    expect(await total("Service income")).toBe(-750);

    const again: string[] = [];
    await runSquareLoans(base, { feed: "Checking", apply: true }, (l) => again.push(l));
    expect(again.join(NL)).toContain("already filed to Square Loan");
    expect(again.join(NL)).toContain("The repayments are already in the books");
    expect(await total("Checking")).toBe(0);
  });
});

describe("Re-filing the owner's Venmo deposits", () => {
  it("files them as Owner investment, saves a rule, and changes nothing the second time", async () => {
    process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-refile-"));
    base = await freshDb();
    db = asUser(base, await makeUser(base));
    co = await createCompany(db, { name: "Venmo Books", timezone: "America/Chicago" });
    const savings = (await acct("Savings"))!;
    const text = ["Date,Details,Amount", "9/2/26,Venmo cashout,$100.00", "9/9/26,VENMO transfer,$50.00", "9/10/26,Card payment,$20.00"].join(NL);
    await importStatement(db, co, { accountId: savings, fileName: "downtown.csv", text, mapping: guessMapping(parseCsv(text)) });
    await file(savings, "Venmo cashout", "Uncategorized income");
    await file(savings, "VENMO transfer", "Product sales");
    await file(savings, "Card payment", "Product sales");

    const dry: string[] = [];
    await runRefile(base, { account: "Savings", matching: "Venmo", to: "Owner investment", apply: false }, (l) => dry.push(l));
    expect(await total("Owner investment")).toBe(0);

    const out: string[] = [];
    await runRefile(base, { account: "Savings", matching: "Venmo", to: "Owner investment", apply: true }, (l) => out.push(l));
    const t = out.join(NL);
    expect(t).toContain(`1. 2026-09-02 $100.00 "Venmo cashout": was Uncategorized income, now Owner investment`);
    expect(t).toContain(`1. 2026-09-09 $50.00 "VENMO transfer": was Product sales, now Owner investment`);
    expect(t).toContain("Re-filed 2 of 2 lines, $150.00");
    expect(t).toContain(`2. Saved a rule "Venmo deposits are Owner investment"`);
    expect(await total("Owner investment")).toBe(-15000);
    expect(await total("Uncategorized income")).toBe(0);
    expect(await total("Product sales")).toBe(-2000);

    const again: string[] = [];
    await runRefile(base, { account: "Savings", matching: "Venmo", to: "Owner investment", apply: true }, (l) => again.push(l));
    expect(again.join(NL)).toContain("Re-filed 0 of 2 lines");
    expect(again.join(NL)).toContain("is already there");
    expect(await total("Owner investment")).toBe(-15000);
  });
});
