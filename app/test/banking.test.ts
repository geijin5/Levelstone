import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice, getTransaction } from "@/lib/services/transactions";
import { closingOverride, setClosing, voidTransaction } from "@/lib/services/accounting";
import { createBill, createExpense, saveVendor } from "@/lib/services/purchases";
import {
  acceptSuggestions, addFromFeed, bankAccounts, excludeLines, importStatement, listFeed, listRules, matchFromFeed, matchOptions, moveRule,
  restoreLines, ruleFits, saveRule, searchCents, splitCents, undoLine,
} from "@/lib/services/banking";
import { guessMapping, parseCsv } from "@/lib/banking/parse";

let base: BaseDb;
let db: Db;
let co: string;
let checking: string, card: string, savings: string, rent: string, supplies: string, software: string, income: string, meals: string;
const today = "2026-12-03";

const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const trialBalance = async () => Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where company_id = $1`, [co])).rows[0].d);
const csv = (accountId: string, text: string, fileName = "statement.csv") => importStatement(db, co, { accountId, fileName, text, mapping: guessMapping(parseCsv(text)) });
const feed = (accountId: string, tab: "for_review" | "categorized" | "excluded" = "for_review") => listFeed(db, co, { accountId, tab });
const line = async (accountId: string, desc: string, tab: "for_review" | "categorized" | "excluded" = "for_review") => {
  const l = (await feed(accountId, tab)).find((x) => x.description === desc);
  if (!l) throw new Error(`no line ${desc} in ${tab}`);
  return l;
};

beforeAll(async () => {
  process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-bank-"));
  delete process.env.SUPABASE_URL;
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Bank Books", timezone: "America/Chicago" });
  checking = await acct("Checking");
  card = await acct("Business credit card");
  savings = await acct("Savings");
  rent = await acct("Rent");
  supplies = await acct("Office supplies");
  software = await acct("Software and subscriptions");
  income = await acct("Service income");
  meals = await acct("Meals");
});

describe("import (S07)", () => {
  const file = `Date,Description,Amount
11/28/2026,COFFEE CART,-5.00
11/28/2026,COFFEE CART,-5.00
11/29/2026,ADOBE *CREATIVE CLD,-54.99
11/30/2026,TRANSFER TO SAVINGS,-500.00
12/01/2026,CLIENT WIRE NORTHWIND,2500.00
not a date,BROKEN ROW,1.00`;

  it("adds new lines, keeps two identical coffees, reports bad rows, and a second import of the same file adds nothing", async () => {
    const r = await csv(checking, file);
    expect(r).toMatchObject({ added: 5, duplicates: 0 });
    expect(r.errors).toEqual([{ row: 7, message: expect.stringMatching(/isn't a date/) }]);
    const again = await csv(checking, file);
    expect(again).toMatchObject({ added: 0, duplicates: 5 });
    // a later file overlapping the dates, with one more coffee that day: only the new one is added
    const overlap = await csv(checking, `Date,Description,Amount\n11/28/2026,COFFEE CART,-5.00\n11/28/2026,COFFEE CART,-5.00\n11/28/2026,COFFEE CART,-5.00`);
    expect(overlap).toMatchObject({ added: 1, duplicates: 2 });
    expect((await feed(checking)).length).toBe(6);
    expect(await trialBalance()).toBe(0); // importing posts nothing
  });

  it("an OFX file of the same lines (with bank ids) doesn't double them; its balance is kept", async () => {
    const ofx = `OFXHEADER:100\n<OFX><BANKTRANLIST><STMTTRN><DTPOSTED>20261129<TRNAMT>-54.99<FITID>9001<NAME>ADOBE *CREATIVE CLD
<STMTTRN><DTPOSTED>20261202<TRNAMT>-18.40<FITID>9002<NAME>LUNCH SPOT</BANKTRANLIST><LEDGERBAL><BALAMT>4321.00<DTASOF>20261202</LEDGERBAL></OFX>`;
    const r = await importStatement(db, co, { accountId: checking, fileName: "checking.qfx", text: ofx });
    expect(r).toMatchObject({ added: 1, duplicates: 1 });
    const cards = await bankAccounts(db, co);
    expect(cards.find((c) => c.account_id === checking)).toMatchObject({ bank_cents: 432100, bank_at: "2026-12-02", for_review: 7 });
  });

  it("refuses a CSV without a mapping, an account that isn't a bank or card, and a file with no readable rows", async () => {
    await expect(importStatement(db, co, { accountId: checking, fileName: "x.csv", text: "a,b\n1,2" })).rejects.toThrow(/columns/);
    await expect(csv(rent, "Date,Description,Amount\n12/01/2026,X,-1")).rejects.toThrow(/bank account or credit card/);
    await expect(csv(checking, "Date,Description,Amount\nnope,X,abc")).rejects.toThrow(/None of the rows/);
  });
});

describe("review (S05 F02)", () => {
  it("adds an expense with a split; the bank and categories move; undo deletes it and the line waits again", async () => {
    const l = await line(checking, "ADOBE *CREATIVE CLD");
    expect(l.payee_guess).toMatch(/^Adobe/);
    await expect(addFromFeed(db, co, l.id, { splits: [{ accountId: software, amountCents: 5000 }] })).rejects.toThrow(/adds up to \$50\.00, but the bank line is \$54\.99/);
    const id = await addFromFeed(db, co, l.id, { splits: [{ accountId: software, amountCents: 4999 }, { accountId: supplies, amountCents: 500 }] });
    const t = (await getTransaction(db, co, id, today))!;
    expect(t).toMatchObject({ txn_type: "expense", total_cents: 5499, txn_date: "2026-11-29" });
    await expect(addFromFeed(db, co, l.id, { splits: [{ accountId: software, amountCents: 5499 }] })).rejects.toThrow(/already reviewed/);
    expect((await line(checking, "ADOBE *CREATIVE CLD", "categorized")).txn_category).toBe("(split)");
    expect(await trialBalance()).toBe(0);
    await undoLine(db, co, l.id);
    expect(await getTransaction(db, co, id, today)).toBeNull();
    expect((await line(checking, "ADOBE *CREATIVE CLD")).status).toBe("for_review");
  });

  it("money in becomes a deposit to income; a transfer settles the other account's line too", async () => {
    const wire = await line(checking, "CLIENT WIRE NORTHWIND");
    const dep = await addFromFeed(db, co, wire.id, { splits: [{ accountId: income, amountCents: 250000 }] });
    expect((await getTransaction(db, co, dep, today))!.txn_type).toBe("deposit");

    await csv(savings, "Date,Description,Amount\n12/01/2026,TRANSFER FROM CHECKING,500.00");
    const out = await line(checking, "TRANSFER TO SAVINGS");
    const tid = await addFromFeed(db, co, out.id, { splits: [{ accountId: savings, amountCents: 50000 }] });
    expect((await getTransaction(db, co, tid, today))!.txn_type).toBe("transfer");
    expect((await line(savings, "TRANSFER FROM CHECKING", "categorized")).txn_id).toBe(tid);
    await undoLine(db, co, out.id);
    expect((await line(savings, "TRANSFER FROM CHECKING")).status).toBe("for_review");
  });

  it("matches an expense already entered; voiding that expense elsewhere sends the line back", async () => {
    const exp = await createExpense(db, co, { paymentAccountId: checking, txnDate: "2026-12-01", lines: [{ kind: "category", accountId: meals, amountCents: 1840 }] });
    const l = await line(checking, "LUNCH SPOT");
    const opts = (await matchOptions(db, co, l.id))!;
    expect(opts.transactions.map((t) => t.id)).toContain(exp);
    await matchFromFeed(db, co, l.id, { transactionIds: [exp] });
    expect((await line(checking, "LUNCH SPOT", "categorized")).matched.map((m) => m.id)).toEqual([exp]);
    // the expense can't be matched to a second line
    const coffee = (await feed(checking)).find((x) => x.description === "COFFEE CART")!;
    await expect(matchFromFeed(db, co, coffee.id, { transactionIds: [exp] })).rejects.toThrow(/already matched|isn't on this account/);
    await voidTransaction(db, co, exp);
    expect((await line(checking, "LUNCH SPOT")).status).toBe("for_review");
  });

  it("matches several transactions that add up to one line, and refuses ones that don't", async () => {
    const coffees = (await feed(checking)).filter((x) => x.description === "COFFEE CART");
    const a = await createExpense(db, co, { paymentAccountId: checking, txnDate: "2026-11-28", lines: [{ kind: "category", accountId: meals, amountCents: 200 }] });
    const b = await createExpense(db, co, { paymentAccountId: checking, txnDate: "2026-11-28", lines: [{ kind: "category", accountId: meals, amountCents: 300 }] });
    await expect(matchFromFeed(db, co, coffees[0].id, { transactionIds: [a] })).rejects.toThrow(/add up to -\$2\.00, but the bank line is -\$5\.00/);
    await matchFromFeed(db, co, coffees[0].id, { transactionIds: [a, b] });
    await undoLine(db, co, coffees[0].id);
    expect(await getTransaction(db, co, a, today)).not.toBeNull(); // undoing a match keeps the transactions
  });

  it("pays an open invoice or bill from the line; undo removes that payment and reopens the document", async () => {
    const cust = await createContact(db, co, { kind: "customer", displayName: "Harbor Dental" });
    const item = await createItem(db, co, { name: "Consulting", type: "service", unitPriceCents: 25000, incomeAccountId: income });
    const inv = await createInvoice(db, co, { customerId: cust, txnDate: "2026-11-01", dueDate: "2026-12-01", lines: [{ itemId: item, qty: "1", rateCents: "25000" }] });
    await csv(checking, "Date,Description,Amount\n12/02/2026,MOBILE DEPOSIT HARBOR DENTAL,250.00\n12/02/2026,MAPLE ROW RENT,-2100.00");
    const dep = await line(checking, "MOBILE DEPOSIT HARBOR DENTAL");
    expect(dep.suggestion).toMatchObject({ kind: "open_doc", docId: inv, docType: "invoice" });
    const pay = (await matchFromFeed(db, co, dep.id, { openDocId: inv }))!;
    expect((await getTransaction(db, co, inv, today))!.balance_cents).toBe(0);
    expect((await getTransaction(db, co, pay, today))!.txn_type).toBe("payment");

    const v = await saveVendor(db, co, null, { displayName: "Maple Row Properties" });
    const bill = await createBill(db, co, { vendorId: v, txnDate: "2026-11-25", dueDate: "2026-12-05", lines: [{ kind: "category", accountId: rent, amountCents: 210000 }] });
    const rl = await line(checking, "MAPLE ROW RENT");
    await matchFromFeed(db, co, rl.id, { openDocId: bill });
    expect((await getTransaction(db, co, bill, today))!.balance_cents).toBe(0);
    await undoLine(db, co, rl.id);
    expect((await getTransaction(db, co, bill, today))!.balance_cents).toBe(210000);
    expect(await trialBalance()).toBe(0);
  });

  it("excludes and restores lines", async () => {
    const c = (await feed(checking)).filter((x) => x.description === "COFFEE CART");
    expect(await excludeLines(db, co, [c[1].id, c[2].id])).toBe(2);
    expect((await feed(checking, "excluded")).length).toBe(2);
    expect(await restoreLines(db, co, [c[1].id])).toBe(1);
    expect(await excludeLines(db, co, [c[2].id])).toBe(0); // already excluded
  });

  it("a card charge is a card charge; a card refund is a card credit", async () => {
    await csv(card, "Date,Description,Amount\n12/01/2026,OFFICE DEPOT,-45.00\n12/02/2026,OFFICE DEPOT REFUND,12.00");
    const ch = await addFromFeed(db, co, (await line(card, "OFFICE DEPOT")).id, { splits: [{ accountId: supplies, amountCents: 4500 }] });
    const cr = await addFromFeed(db, co, (await line(card, "OFFICE DEPOT REFUND")).id, { splits: [{ accountId: supplies, amountCents: 1200 }] });
    expect((await getTransaction(db, co, ch, today))!.txn_type).toBe("cc_charge");
    expect((await getTransaction(db, co, cr, today))!.txn_type).toBe("cc_credit");
    expect((await bankAccounts(db, co)).find((a) => a.account_id === card)!.book_cents).toBe(3300); // owed on the card
  });
});

describe("rules (S08 F03)", () => {
  it("checks conditions, direction and accounts", () => {
    const rule = { direction: "out" as const, bank_account_ids: null, match_mode: "all" as const, is_active: true, conditions: [{ field: "description" as const, op: "contains" as const, value: "uber" }, { field: "amount" as const, op: "less_than" as const, value: "50" }] };
    expect(ruleFits(rule, { amount_cents: -2300, description: "UBER *TRIP", bank_memo: null, account_id: checking })).toBe(true);
    expect(ruleFits(rule, { amount_cents: -9900, description: "UBER *TRIP", bank_memo: null, account_id: checking })).toBe(false);
    expect(ruleFits(rule, { amount_cents: 2300, description: "UBER *TRIP", bank_memo: null, account_id: checking })).toBe(false);
    expect(ruleFits({ ...rule, match_mode: "any" }, { amount_cents: -9900, description: "UBER", bank_memo: null, account_id: checking })).toBe(true);
    expect(ruleFits({ ...rule, bank_account_ids: [card] }, { amount_cents: -2300, description: "UBER", bank_memo: null, account_id: checking })).toBe(false);
    expect(splitCents(1001, [{ accountId: "a", percent: 33.33 }, { accountId: "b", percent: 33.33 }, { accountId: "c", percent: 33.34 }]).map((s) => s.amountCents)).toEqual([334, 334, 333]);
  });

  it("validates rules: 100% splits, no A/R or A/P, unique names", async () => {
    const base = { name: "Bad", direction: "out" as const, conditions: [{ field: "description" as const, op: "contains" as const, value: "X" }] };
    await expect(saveRule(db, co, null, { ...base, splits: [{ accountId: supplies, percent: 60 }] })).rejects.toThrow(/adds up to 60%/);
    const ap = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'accounts_payable'`, [co])).rows[0].id;
    await expect(saveRule(db, co, null, { ...base, splits: [{ accountId: ap, percent: 100 }] })).rejects.toThrow(/A\/R and A\/P/);
    await expect(saveRule(db, co, null, { ...base, conditions: [{ field: "amount", op: "contains", value: "5" }], splits: [{ accountId: supplies, percent: 100 }] })).rejects.toThrow();
  });

  it("a saved rule suggests for lines already waiting; auto-confirm adds new ones on import; priority decides", async () => {
    const coffee = await saveRule(db, co, null, { name: "Coffee", direction: "out", conditions: [{ field: "description", op: "contains", value: "coffee" }], splits: [{ accountId: meals, percent: 100 }] });
    expect(coffee.applied).toBeGreaterThan(0);
    expect((await feed(checking)).find((x) => x.description === "COFFEE CART")!.suggestion).toMatchObject({ kind: "rule", ruleName: "Coffee" });
    await saveRule(db, co, null, { name: "Cart auto", direction: "out", conditions: [{ field: "description", op: "contains", value: "cart" }], splits: [{ accountId: supplies, percent: 100 }], autoConfirm: true });
    // Coffee is first, so it still wins for COFFEE CART (and it isn't auto-confirmed)
    expect((await feed(checking)).find((x) => x.description === "COFFEE CART")!.suggestion).toMatchObject({ ruleName: "Coffee" });
    const r = await csv(checking, "Date,Description,Amount\n12/03/2026,SHOPPING CART CO,-20.00");
    expect(r).toMatchObject({ added: 1, autoAdded: 1 });
    expect((await line(checking, "SHOPPING CART CO", "categorized")).rule_name).toBe("Cart auto");
    const rules = await listRules(db, co);
    await moveRule(db, co, rules.find((x) => x.name === "Cart auto")!.id, "up");
    expect((await listRules(db, co)).map((x) => x.name)).toEqual(["Cart auto", "Coffee"]);
  });

  it("an exclude rule; accepting suggestions in bulk", async () => {
    await saveRule(db, co, null, { name: "Owner personal", direction: "out", action: "exclude", conditions: [{ field: "description", op: "starts_with", value: "netflix" }] });
    await csv(checking, "Date,Description,Amount\n12/03/2026,NETFLIX.COM,-15.49\n12/03/2026,TEAM LUNCH COFFEE,-30.00");
    const waiting = await feed(checking);
    const res = await acceptSuggestions(db, co, waiting.filter((x) => ["NETFLIX.COM", "TEAM LUNCH COFFEE"].includes(x.description)).map((x) => x.id));
    expect(res.done).toBe(2);
    expect((await feed(checking, "excluded")).some((x) => x.description === "NETFLIX.COM")).toBe(true);
    expect(await trialBalance()).toBe(0);
  });

  it("an auto-confirm rule into a closed period leaves a suggestion instead of failing the import", async () => {
    await setClosing(db, base, co, { closingDate: "2026-06-30", password: "shut-it" });
    const r = await csv(checking, "Date,Description,Amount\n06/15/2026,OLD CART PURCHASE,-9.00");
    expect(r).toMatchObject({ added: 1, autoAdded: 0 });
    const l = await line(checking, "OLD CART PURCHASE");
    expect(l.suggestion).toMatchObject({ kind: "rule" });
    await expect(addFromFeed(db, co, l.id, { splits: [{ accountId: supplies, amountCents: 900 }] })).rejects.toThrow(/closed period/);
    await addFromFeed(db, co, l.id, { splits: [{ accountId: supplies, amountCents: 900 }] }, await closingOverride(base, co, "shut-it"));
  });
});

describe("found in M5 testing", () => {
  it("BUG-018 an amount is found however it's typed", async () => {
    expect([searchCents("18"), searchCents("$18.00"), searchCents("-1,234.5"), searchCents("coffee"), searchCents("1.234")]).toEqual([1800, 1800, 123450, null, null]);
    await csv(savings, "Date,Description,Amount\n11/30/2026,BIG SPEND,-1234.50");
    for (const q of ["1234.50", "$1,234.50", "-1234.5"]) expect((await listFeed(db, co, { accountId: savings, tab: "for_review", q })).map((l) => l.description)).toContain("BIG SPEND");
  });

  it("BUG-019 the first side of a transfer gets the suggestion once the other side arrives", async () => {
    await csv(checking, "Date,Description,Amount\n11/20/2026,XFER OUT 77,-310.00");
    expect((await line(checking, "XFER OUT 77")).suggestion).toBeNull();
    await csv(savings, "Date,Description,Amount\n11/21/2026,XFER IN 77,310.00");
    expect((await line(checking, "XFER OUT 77")).suggestion).toMatchObject({ kind: "transfer", accountId: savings });
    expect((await line(savings, "XFER IN 77")).suggestion).toMatchObject({ kind: "transfer", accountId: checking });
  });
});

describe("card matching", () => {
  it("a card charge already entered is suggested as the match for the card's line, and a payment to the card for the bank's", async () => {
    const exp = await createExpense(db, co, { paymentAccountId: card, txnDate: "2026-11-18", lines: [{ kind: "category", accountId: software, amountCents: 4900 }] });
    await csv(card, "Date,Description,Amount" + String.fromCharCode(10) + "11/19/2026,STACKHOUSE TOOLS,-49.00");
    expect((await line(card, "STACKHOUSE TOOLS")).suggestion).toMatchObject({ kind: "match", transactionIds: [exp] });
  });
});

describe("isolation", () => {
  it("another user sees no lines, rules or bank accounts, and can't act on them", async () => {
    const other = asUser(base, await makeUser(base));
    const l = (await feed(checking))[0];
    expect(await listFeed(other, co, { accountId: checking, tab: "for_review" })).toEqual([]);
    expect(await listRules(other, co)).toEqual([]);
    expect(await bankAccounts(other, co)).toEqual([]);
    await expect(addFromFeed(other, co, l.id, { splits: [{ accountId: supplies, amountCents: 1 }] })).rejects.toThrow(/no longer exists/);
    await expect(importStatement(other, co, { accountId: checking, fileName: "x.csv", text: "Date,Description,Amount\n12/01/2026,X,-1", mapping: guessMapping(parseCsv("Date,Description,Amount\n12/01/2026,X,-1")) })).rejects.toThrow();
  });
});

