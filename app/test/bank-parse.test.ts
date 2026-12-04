import { describe, expect, it } from "vitest";
import { applyMapping, detectKind, fingerprintInputs, guessDateOrder, guessMapping, guessPayee, parseAmount, parseCsv, parseDate, parseOfx } from "@/lib/banking/parse";

describe("amounts", () => {
  it("reads the ways banks write money", () => {
    expect(parseAmount("1,234.56")).toBe(123456);
    expect(parseAmount("$12")).toBe(1200);
    expect(parseAmount("(12.00)")).toBe(-1200);
    expect(parseAmount("12.00-")).toBe(-1200);
    expect(parseAmount("-0.5")).toBe(-50);
    expect(parseAmount("+3.10")).toBe(310);
    expect(parseAmount("1.234,56", true)).toBe(123456);
    expect(parseAmount("-3,50", true)).toBe(-350);
    expect(parseAmount("12.345")).toBe(1235);
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("1e5")).toBeNull();
  });
});

describe("dates", () => {
  it("reads common formats and refuses impossible ones", () => {
    expect(parseDate("12/03/2026", "MDY")).toBe("2026-12-03");
    expect(parseDate("03/12/2026", "DMY")).toBe("2026-12-03");
    expect(parseDate("2026-12-03", "MDY")).toBe("2026-12-03");
    expect(parseDate("20261203", "MDY")).toBe("2026-12-03");
    expect(parseDate("3-Dec-26", "MDY")).toBe("2026-12-03");
    expect(parseDate("Dec 3, 2026", "DMY")).toBe("2026-12-03");
    expect(parseDate("12/3/26", "MDY")).toBe("2026-12-03");
    expect(parseDate("2/30/2026", "MDY")).toBeNull();
    expect(parseDate("2/29/2028", "MDY")).toBe("2028-02-29");
    expect(parseDate("12/03/2026 14:05", "MDY")).toBe("2026-12-03");
  });
  it("guesses day-first when a day is over 12", () => {
    expect(guessDateOrder(["01/02/2026", "25/02/2026"])).toBe("DMY");
    expect(guessDateOrder(["01/02/2026", "02/25/2026"])).toBe("MDY");
    expect(guessDateOrder(["2026-02-01"])).toBe("YMD");
  });
});

describe("CSV", () => {
  it("handles quotes, commas in fields, BOM, CRLF and semicolons", () => {
    expect(parseCsv('﻿Date,Description,Amount\r\n12/01/2026,"Joe\'s Diner, Main St",-12.50\r\n\r\n12/02/2026,"He said ""hi""",5\r\n')).toEqual([
      ["Date", "Description", "Amount"], ["12/01/2026", "Joe's Diner, Main St", "-12.50"], ["12/02/2026", 'He said "hi"', "5"],
    ]);
    expect(parseCsv("Datum;Omschrijving;Bedrag\n01-12-2026;Koffie;-3,50")).toEqual([["Datum", "Omschrijving", "Bedrag"], ["01-12-2026", "Koffie", "-3,50"]]);
  });

  it("maps a signed Amount column", () => {
    const rows = parseCsv("Posted Date,Description,Amount,Balance\n12/01/2026,STARBUCKS #123,-4.75,100.00\n12/02/2026,ACME PAYROLL,1500.00,1595.25");
    const m = guessMapping(rows);
    expect(m).toMatchObject({ hasHeader: true, date: 0, description: 1, amount: 2, moneyOut: null, moneyIn: null, dateOrder: "MDY" });
    const r = applyMapping(rows, m);
    expect(r.errors).toEqual([]);
    expect(r.lines.map((l) => [l.date, l.amountCents, l.description])).toEqual([["2026-12-01", -475, "STARBUCKS #123"], ["2026-12-02", 150000, "ACME PAYROLL"]]);
  });

  it("maps separate Debit and Credit columns, and day-first European files", () => {
    const rows = parseCsv("Date;Details;Debit;Credit\n25/11/2026;Rent;1.200,00;\n26/11/2026;Client;;2.500,50");
    const m = guessMapping(rows);
    expect(m).toMatchObject({ amount: null, moneyOut: 2, moneyIn: 3, dateOrder: "DMY", decimalComma: true });
    expect(applyMapping(rows, m).lines.map((l) => l.amountCents)).toEqual([-120000, 250050]);
  });

  it("works without a header row, and reports bad rows with their row number", () => {
    const rows = parseCsv("12/01/2026,-20.00,COFFEE\nnot a date,-1,X\n12/03/2026,abc,Y\n12/04/2026,0,PENDING HOLD");
    const m = guessMapping(rows);
    expect(m).toMatchObject({ hasHeader: false, date: 0, amount: 1, description: 2 });
    const r = applyMapping(rows, m);
    expect(r.lines).toHaveLength(1);
    expect(r.errors.map((e) => e.row)).toEqual([2, 3]);
  });

  it("flips card statements where charges are positive", () => {
    const rows = parseCsv("Date,Description,Amount\n12/01/2026,Office Depot,45.00");
    expect(applyMapping(rows, { ...guessMapping(rows), flipSign: true }).lines[0].amountCents).toBe(-4500);
  });
});

describe("OFX / QFX", () => {
  const sgml = `OFXHEADER:100
DATA:OFXSGML
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261201120000[-5:EST]<TRNAMT>-42.10<FITID>A1<NAME>SHELL OIL 5744<MEMO>FUEL
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261202<TRNAMT>900.00<FITID>A2<NAME>DEPOSIT &amp; CO
</BANKTRANLIST><LEDGERBAL><BALAMT>1234.56<DTASOF>20261203</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  it("reads SGML statements with bank ids and the ledger balance", () => {
    expect(detectKind(sgml)).toBe("ofx");
    const r = parseOfx(sgml);
    expect(r.errors).toEqual([]);
    expect(r.lines).toEqual([
      { row: 1, date: "2026-12-01", amountCents: -4210, description: "SHELL OIL 5744", memo: "FUEL", bankId: "A1" },
      { row: 2, date: "2026-12-02", amountCents: 90000, description: "DEPOSIT & CO", memo: null, bankId: "A2" },
    ]);
    expect(r.balance).toEqual({ cents: 123456, date: "2026-12-03" });
  });
  it("reads XML statements too", () => {
    const xml = `<?xml version="1.0"?><OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261130</DTPOSTED><TRNAMT>-9.99</TRNAMT><FITID>X9</FITID><NAME>STREAMING</NAME></STMTTRN></BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;
    expect(parseOfx(xml).lines).toEqual([{ row: 1, date: "2026-11-30", amountCents: -999, description: "STREAMING", memo: null, bankId: "X9" }]);
  });
});

describe("fingerprints and payees", () => {
  it("two identical coffees in one file both survive; the same file twice gives the same keys", () => {
    const l = { row: 1, date: "2026-12-01", amountCents: -500, description: "coffee  shop", memo: null, bankId: null };
    const a = fingerprintInputs("acct", [l, { ...l, row: 2 }]);
    expect(a[0]).not.toBe(a[1]);
    expect(fingerprintInputs("acct", [l, { ...l, row: 2 }])).toEqual(a);
    expect(fingerprintInputs("acct", [{ ...l, description: "COFFEE SHOP" }])[0]).toBe(a[0]);
  });
  it("guesses a readable payee", () => {
    expect(guessPayee("POS PURCHASE STARBUCKS #1234 SEATTLE WA 12/01")).toBe("Starbucks Seattle");
    expect(guessPayee("ACH DEBIT ADOBE *CREATIVE CLD 800-833-6687 CA")).toMatch(/^Adobe/);
    expect(guessPayee("ZELLE")).toBe("Zelle");
  });
});
