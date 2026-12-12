import { parseAmount, type CsvMapping, type ParseResult } from "./parse";

/** What a statement file says about which account it's from, beyond its lines. Pure. */
export type StatementFacts = {
  /** the account number's last four digits, when the file carries one */
  last4: string | null;
  /** the balance before the file's first line, from a running balance column that adds up */
  openingCents: number | null;
  firstDate: string;
  lastDate: string;
};

const digits4 = (s: string | null | undefined) => {
  const d = (s ?? "").replace(/[^0-9]/g, "");
  return d.length >= 4 ? d.slice(-4) : null;
};

/** the account in an OFX file's BANKACCTFROM or CCACCTFROM (never the other side of a transfer) */
function ofxLast4(text: string): string | null {
  const from = /<(?:BANK|CC)ACCTFROM>([\s\S]*?)(?:<\/(?:BANK|CC)ACCTFROM>|<BANKTRANLIST>|$)/i.exec(text)?.[1] ?? "";
  return digits4(/<ACCTID>([^<\r\n]*)/i.exec(from)?.[1]);
}

/** an account or card number column, only when every row agrees */
function csvLast4(rows: string[][], hasHeader: boolean): string | null {
  if (!hasHeader) return null;
  const col = rows[0].findIndex((h) => /^(account|card|acct)\.? ?(number|no\.?|num|#)$/i.test(h.trim()));
  if (col < 0) return null;
  const seen = new Set(rows.slice(1).map((r) => digits4(r[col])).filter(Boolean));
  return seen.size === 1 ? [...seen][0]! : null;
}

/** the balance before the first line. Null unless nearly every step of the column adds up, whichever way it's sorted. */
export function openingBalance(rows: string[][], mapping: CsvMapping, parsed: ParseResult): number | null {
  if (!mapping.hasHeader || !parsed.lines.length) return null;
  const col = rows[0].findIndex((h) => /^(running |ledger |ending |account )?balance( \(.*\))?$/i.test(h.trim()));
  if (col < 0) return null;
  const pts = parsed.lines.map((l) => ({ amount: l.amountCents, balance: parseAmount(rows[l.row - 1]?.[col] ?? "", mapping.decimalComma) }));
  if (pts.some((p) => p.balance == null)) return null;
  const p = pts as { amount: number; balance: number }[];
  if (p.length === 1) return p[0].balance - p[0].amount;
  const steps = p.length - 1;
  let up = 0, down = 0;
  for (let i = 1; i < p.length; i++) {
    if (p[i].balance === p[i - 1].balance + p[i].amount) up++;
    if (p[i - 1].balance === p[i].balance + p[i - 1].amount) down++;
  }
  if (Math.max(up, down) < steps * 0.9) return null;
  const first = up >= down ? p[0] : p[p.length - 1];
  return first.balance - first.amount;
}

export function statementFacts(text: string, rows: string[][] | null, mapping: CsvMapping | null, parsed: ParseResult): StatementFacts {
  const dates = parsed.lines.map((l) => l.date).sort();
  return {
    last4: rows && mapping ? csvLast4(rows, mapping.hasHeader) : ofxLast4(text),
    openingCents: rows && mapping ? openingBalance(rows, mapping, parsed) : null,
    firstDate: dates[0] ?? "",
    lastDate: dates[dates.length - 1] ?? "",
  };
}
