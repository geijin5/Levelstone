import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { acceptSuggestions, addFromFeed, ensureBankAccount, importStatement, listFeed, saveRule } from "@/lib/services/banking";
import { findDuplicates, findTransferPairs, importFiles, moveLines, previewMove, recordTransfers, removeDuplicates, textSimilarity } from "@/lib/services/bank-cleanup";
import { guessMapping, parseCsv } from "@/lib/banking/parse";

/**
 * The case that started this: a Square feed in the "Square" account, plus two Square statements
 * uploaded into it. One is the Square balance (payout batches of sales the feed already has, and
 * transfers out to Checking); the other is really the Square Checking account's.
 */
let base: BaseDb;
let db: Db;
let co: string;
let square: string, squareChecking: string, sales: string, draws: string, investment: string, supplies: string;

const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const csv = (accountId: string, text: string, fileName: string) => importStatement(db, co, { accountId, fileName, text, mapping: guessMapping(parseCsv(text)) });
const feed = (accountId: string, tab: "for_review" | "categorized" | "excluded" = "for_review") => listFeed(db, co, { accountId, tab });
const line = async (accountId: string, desc: string, tab: "for_review" | "categorized" | "excluded" = "for_review") => {
  const l = (await feed(accountId, tab)).find((x) => x.description === desc);
  if (!l) throw new Error(`no line ${desc} in ${tab}`);
  return l;
};
const add = (id: string, accountId: string, cents: number) => addFromFeed(db, co, id, { splits: [{ accountId, amountCents: Math.abs(cents) }] });
const ledgerOn = async (accountId: string) => Number((await db.query<{ n: number }>(`select coalesce(sum(debit_cents - credit_cents), 0)::bigint n from ledger_entries where account_id = $1`, [accountId])).rows[0].n);

beforeAll(async () => {
  process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-cleanup-"));
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Cleanup Books", timezone: "America/Chicago" });
  square = await acct("Checking");
  squareChecking = await acct("Savings");
  sales = await acct("Product sales");
  draws = await acct("Owner draws");
  investment = await acct("Owner investment");
  supplies = await acct("Office supplies");
  // the Square feed: two sales and a fee, as the sync writes them
  const bank = await db.transaction((tx) => ensureBankAccount(tx, co, square));
  for (const [id, date, cents, desc] of [
    ["square:pay:a", "2026-07-02", 2000, "Square sale #A · Visa ··1111"],
    ["square:fee:a", "2026-07-02", -60, "Square processing fee on sale #A"],
    ["square:pay:b", "2026-07-02", 1000, "Square sale #B · Visa ··2222"],
  ] as const) {
    await base.query(`insert into bank_feed_txns (company_id, bank_account_id, external_id, posted_date, amount_cents, description, payee_guess) values ($1,$2,$3,$4,$5,$6,'Square')`, [co, bank.id, id, date, cents, desc]);
  }
});

describe("finding duplicates as they're imported", () => {
  it("a payout batch the Square feed already has is suggested as a duplicate, and no rule files it", async () => {
    await csv(square, `Date,Details,Amount
7/3/26,2 Activities,$29.40
7/4/26,Transfer out,-$29.40
7/6/26,ADOBE *CREATIVE CLD,-$54.99`, "all-activity.csv");
    const batch = await line(square, "2 Activities");
    expect(batch.suggestion).toMatchObject({ kind: "duplicate", lineId: null });
    expect((await line(square, "Transfer out")).suggestion?.kind).not.toBe("duplicate");
  });

  it("the same charge from another file, worded differently a day later, points at the first copy", async () => {
    await csv(square, `Date,Description,Amount
7/7/26,ADOBE CREATIVE CLOUD,-54.99
7/8/26,STAPLES,-12.00`, "statement.csv");
    const first = await line(square, "ADOBE *CREATIVE CLD");
    const copy = await line(square, "ADOBE CREATIVE CLOUD");
    expect(copy.suggestion).toMatchObject({ kind: "duplicate", lineId: first.id, label: expect.stringContaining("all-activity.csv") });
    expect(first.suggestion?.kind).not.toBe("duplicate");
    expect((await line(square, "STAPLES")).suggestion?.kind).not.toBe("duplicate");
  });

  it("accepting a duplicate suggestion excludes the copy", async () => {
    const copy = await line(square, "ADOBE CREATIVE CLOUD");
    expect(await acceptSuggestions(db, co, [copy.id])).toMatchObject({ done: 1 });
    expect((await feed(square, "excluded")).map((l) => l.description)).toEqual(["ADOBE CREATIVE CLOUD"]);
  });
});

describe("clean up: duplicates", () => {
  it("lists the payout batch, and a copy already in the books as a likely pair", async () => {
    // file both Adobe lines, as if they'd been categorized before the check existed
    const copy = await line(square, "ADOBE CREATIVE CLOUD", "excluded");
    await base.query(`update bank_feed_txns set status = 'for_review', suggestion = null where id = $1`, [copy.id]);
    await add((await line(square, "ADOBE *CREATIVE CLD")).id, supplies, -5499);
    await add(copy.id, supplies, -5499);
    await add((await line(square, "2 Activities")).id, sales, 2940);
    const d = await findDuplicates(db, co, square);
    expect(d.feedStart).toBe("2026-07-02");
    expect(d.batches.map((l) => [l.description, l.status, l.filed_as])).toEqual([["2 Activities", "categorized", "Deposit · Product sales"]]);
    expect(d.likely).toHaveLength(1);
    // the first file's copy is kept
    expect(d.likely[0]).toMatchObject({ keep: { description: "ADOBE *CREATIVE CLD", source: "all-activity.csv" }, remove: { description: "ADOBE CREATIVE CLOUD", source: "statement.csv" }, days: 1 });
    // feed sales never pair with statement lines
    expect([...d.likely, ...d.weaker].flatMap((p) => [p.keep.external_id, p.remove.external_id]).some((x) => x.startsWith("square:"))).toBe(false);
  });

  it("removing takes them out of the books and excludes them; the sales are counted once", async () => {
    const d = await findDuplicates(db, co, square);
    expect(await ledgerOn(sales)).toBe(-2940);
    const r = await removeDuplicates(db, co, [...d.batches.map((l) => l.id), d.likely[0].remove.id]);
    expect(r).toEqual({ removed: 2, reopened: 0 });
    expect(await ledgerOn(sales)).toBe(0);
    expect(await ledgerOn(supplies)).toBe(5499);
    expect((await feed(square, "excluded")).map((l) => l.description).sort()).toEqual(["2 Activities", "ADOBE CREATIVE CLOUD"]);
    const again = await findDuplicates(db, co, square);
    expect([again.batches.length, again.likely.length]).toEqual([0, 0]);
  });
});

describe("clean up: lines in the wrong account, and transfers between accounts", () => {
  it("moves a statement uploaded into the wrong account, taking what it became out of the books", async () => {
    await csv(square, `Date,Details,Amount
7/4/26,Transfer in,$29.40
7/5/26,Walmart,-$18.93`, "all-activity (1).csv");
    const tin = await line(square, "Transfer in");
    await add(tin.id, investment, 2940);
    await add((await line(square, "Transfer out")).id, draws, -2940);
    expect(await ledgerOn(investment)).toBe(-2940);

    const file = (await importFiles(db, co, square)).find((f) => f.file_name === "all-activity (1).csv")!;
    expect(file).toMatchObject({ lines: 2, in_books: 1, first: "2026-07-04", last: "2026-07-05" });
    expect(await previewMove(db, co, { fromAccountId: square, toAccountId: squareChecking, importJobId: file.id })).toMatchObject({ lines: 2, inBooks: 1, alreadyThere: 0, toName: "Savings" });

    expect(await moveLines(db, co, { fromAccountId: square, toAccountId: squareChecking, importJobId: file.id })).toMatchObject({ moved: 2, alreadyThere: 0 });
    expect(await ledgerOn(investment)).toBe(0);
    expect((await feed(squareChecking)).map((l) => l.description).sort()).toEqual(["Transfer in", "Walmart"]);
    expect((await feed(square)).some((l) => l.description === "Walmart")).toBe(false);
    expect(await importFiles(db, co, square)).not.toContainEqual(expect.objectContaining({ id: file.id }));
    expect((await importFiles(db, co, squareChecking)).map((f) => f.id)).toEqual([file.id]);
  });

  it("won't move lines that came from a feed", async () => {
    const sale = (await feed(square)).find((l) => l.description.startsWith("Square sale #A"))!;
    await expect(moveLines(db, co, { fromAccountId: square, toAccountId: squareChecking, lineIds: [sale.id] })).rejects.toThrow(/connection would bring them back/);
  });

  it("pairs money leaving one account with the same money arriving in another, and files it as one transfer", async () => {
    const pairs = await findTransferPairs(db, co, square);
    expect(pairs.map((p) => [p.line.description, p.line.filed_as, p.other.description, p.other.account_name, p.looksLikeTransfer])).toEqual([
      ["Transfer out", "Expense · Owner draws", "Transfer in", "Savings", true],
    ]);
    expect(await recordTransfers(db, co, [{ lineId: pairs[0].line.id, otherLineId: pairs[0].other.id }])).toEqual({ recorded: 1 });
    expect(await ledgerOn(draws)).toBe(0);
    const out = await line(square, "Transfer out", "categorized");
    const into = await line(squareChecking, "Transfer in", "categorized");
    expect(out.txn_type).toBe("transfer");
    expect(into.txn_id).toBe(out.txn_id);
    expect(await findTransferPairs(db, co, square)).toEqual([]);
  });
});

describe("Square payouts into another account", () => {
  it("are suggested as a transfer from the feed's account, and a rule that files them as sales doesn't", async () => {
    await saveRule(db, co, null, { name: "Square sales", direction: "in", conditions: [{ field: "description", op: "contains", value: "Activities" }], splits: [{ accountId: sales, percent: 100 }], autoConfirm: true });
    await csv(squareChecking, `Date,Details,Amount
8/3/26,4 Activities,$41.20`, "checking-august.csv");
    const payout = await line(squareChecking, "4 Activities");
    expect(payout.suggestion).toEqual({ kind: "transfer", accountId: square, label: "Square payout: transfer from Checking" });
    const salesBefore = await ledgerOn(sales);
    expect(await acceptSuggestions(db, co, [payout.id])).toMatchObject({ done: 1 });
    const filed = await line(squareChecking, "4 Activities", "categorized");
    expect(filed.txn_type).toBe("transfer");
    expect(await ledgerOn(sales)).toBe(salesBefore);
  });
});

describe("textSimilarity", () => {
  it("is high for the same merchant written two ways and low for unrelated text", () => {
    expect(textSimilarity("ADOBE *CREATIVE CLD", "ADOBE CREATIVE CLOUD")).toBeGreaterThanOrEqual(0.4);
    expect(textSimilarity("Transfer in", "Check #010355")).toBeLessThan(0.4);
    expect(textSimilarity("Transfer in", "TRANSFER IN")).toBe(1);
  });
});
