import { describe, expect, it } from "vitest";
import { autoApply, dueDateFromTerms, invoiceStatus, lineAmountCents, postInvoice, postPayment, PostingError, toScaled } from "@/lib/ledger/post";

describe("line amounts", () => {
  it("multiplies exactly and rounds half away from zero", () => {
    expect(lineAmountCents("3", "1234.5")).toBe(3704); // 3703.5 → 3704
    expect(lineAmountCents("0.3333", "300")).toBe(100); // 99.99 → 100
    expect(lineAmountCents("1.5", "1999")).toBe(2999); // 2998.5 → 2999
    expect(lineAmountCents("-1", "250")).toBe(-250);
    expect(lineAmountCents("-1.5", "1999")).toBe(-2999); // away from zero
    expect(lineAmountCents("0.1", "0.3")).toBe(0);
    expect(lineAmountCents(2, 10000)).toBe(20000);
  });
  it("avoids binary floating point", () => {
    // 1.005 × 100 in floats is 100.49999…; scaled integers get it right
    expect(lineAmountCents("1.005", "100")).toBe(101);
  });
  it("rejects more than 4 decimals or junk", () => {
    expect(() => toScaled("1.23456")).toThrow(PostingError);
    expect(() => toScaled("abc")).toThrow(PostingError);
    expect(() => toScaled("")).toThrow(PostingError);
  });
});

describe("postInvoice", () => {
  it("debits A/R for the total and credits income per line", () => {
    const e = postInvoice({ arAccountId: "ar", contactId: "c", lines: [
      { lineNo: 1, incomeAccountId: "svc", amountCents: 10000 },
      { lineNo: 2, incomeAccountId: "prod", amountCents: 2550 },
    ] });
    expect(e[0]).toMatchObject({ accountId: "ar", debitCents: 12550, creditCents: 0 });
    expect(e.filter((x) => x.creditCents > 0).map((x) => x.creditCents)).toEqual([10000, 2550]);
  });
  it("handles a discount line as a debit to income", () => {
    const e = postInvoice({ arAccountId: "ar", contactId: "c", lines: [
      { lineNo: 1, incomeAccountId: "svc", amountCents: 10000 },
      { lineNo: 2, incomeAccountId: "disc", amountCents: -1000 },
    ] });
    expect(e.find((x) => x.accountId === "disc")).toMatchObject({ debitCents: 1000 });
    expect(e[0].debitCents).toBe(9000);
  });
  it("refuses empty and negative invoices", () => {
    expect(() => postInvoice({ arAccountId: "ar", contactId: "c", lines: [] })).toThrow(/at least one line/);
    expect(() => postInvoice({ arAccountId: "ar", contactId: "c", lines: [{ lineNo: 1, incomeAccountId: "x", amountCents: -5 }] })).toThrow(/credit memo/);
  });
});

describe("postPayment", () => {
  it("debits the deposit account and credits A/R", () => {
    expect(postPayment({ arAccountId: "ar", depositToAccountId: "bank", contactId: "c", amountCents: 500 })).toEqual([
      { accountId: "bank", debitCents: 500, creditCents: 0, contactId: "c" },
      { accountId: "ar", debitCents: 0, creditCents: 500, contactId: "c" },
    ]);
  });
  it("refuses zero", () => {
    expect(() => postPayment({ arAccountId: "ar", depositToAccountId: "b", contactId: "c", amountCents: 0 })).toThrow();
  });
});

describe("autoApply", () => {
  it("pays the oldest due first and stops when the money runs out", () => {
    const open = [
      { id: "new", txnDate: "2026-11-01", dueDate: "2026-12-01", balanceCents: 5000 },
      { id: "old", txnDate: "2026-09-01", dueDate: "2026-10-01", balanceCents: 3000 },
    ];
    expect(autoApply(4000, open)).toEqual([{ id: "old", amountCents: 3000 }, { id: "new", amountCents: 1000 }]);
    expect(autoApply(9000, open)).toEqual([{ id: "old", amountCents: 3000 }, { id: "new", amountCents: 5000 }]);
  });
});

describe("status and due dates", () => {
  it("derives invoice status", () => {
    expect(invoiceStatus(1000, 1000, false)).toBe("open");
    expect(invoiceStatus(1000, 1000, true)).toBe("sent");
    expect(invoiceStatus(1000, 400, true)).toBe("partial");
    expect(invoiceStatus(1000, 0, true)).toBe("paid");
  });
  it("computes due dates from terms", () => {
    expect(dueDateFromTerms("2026-12-02", { dueDays: 30, dayOfMonthDue: null })).toBe("2027-01-01");
    expect(dueDateFromTerms("2026-12-02", { dueDays: 0, dayOfMonthDue: null })).toBe("2026-12-02");
    expect(dueDateFromTerms("2027-01-31", { dueDays: null, dayOfMonthDue: 31 })).toBe("2027-02-28");
    expect(dueDateFromTerms("2027-01-10", { dueDays: null, dayOfMonthDue: 15 })).toBe("2027-01-15");
  });
});
