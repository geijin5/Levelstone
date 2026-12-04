/**
 * Bank statement files: CSV (any bank's export, with a column mapping) and OFX / QFX (Money and
 * Quicken downloads, SGML or XML flavour). Pure functions, shared by the upload screen (to show the
 * mapping and a preview) and the server (which parses again and is the one that counts).
 */

export type StatementLine = {
  /** row in the file, 1-based, for error messages */
  row: number;
  date: string; // YYYY-MM-DD
  amountCents: number; // + money in, - money out (as the account holder sees it)
  description: string;
  memo: string | null;
  /** the bank's own id for the line (OFX FITID), when the file has one */
  bankId: string | null;
};
export type ParseResult = { lines: StatementLine[]; errors: { row: number; message: string }[]; balance: { cents: number; date: string | null } | null };

export type FileKind = "csv" | "ofx";
export const STATEMENT_ACCEPT = ".csv,.txt,.ofx,.qfx,.qbo";
export const MAX_STATEMENT_BYTES = 3 * 1024 * 1024;

export function detectKind(text: string, name = ""): FileKind {
  if (/\.(ofx|qfx|qbo)$/i.test(name) || /OFXHEADER|<OFX>/i.test(text.slice(0, 4000))) return "ofx";
  return "csv";
}

// ---------------------------------------------------------------------------
// amounts and dates
// ---------------------------------------------------------------------------

/** "1,234.56", "$12", "(12.00)", "12.00-", "-€3,50" (decimal comma) → cents; null when it isn't money */
export function parseAmount(raw: string, decimalComma = false): number | null {
  let s = raw.trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/-\s*$/.test(s)) { neg = !neg; s = s.replace(/-\s*$/, ""); }
  if (/^\s*[-−]/.test(s)) { neg = !neg; s = s.replace(/^\s*[-−]/, ""); }
  if (/^\+/.test(s)) s = s.slice(1);
  s = s.replace(/^(CR|DR)\s+|\s+(CR|DR)$/i, (m) => { if (/DR/i.test(m)) neg = !neg; return ""; });
  s = s.replace(/[\s$€£¥]|USD|EUR|GBP|CAD/gi, "");
  if (s.startsWith("-")) { neg = !neg; s = s.slice(1); }
  if (decimalComma) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  if (!/^\d+(\.\d{1,4})?$|^\.\d{1,4}$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const cents = Number(whole || "0") * 100 + Math.round(Number((frac + "0000").slice(0, 4)) / 100);
  if (!Number.isSafeInteger(cents) || cents > 1e13) return null;
  return neg ? -cents : cents;
}

/** true when the amounts in a column use a decimal comma (1.234,56 or 3,50) */
export function looksDecimalComma(values: string[]): boolean {
  let comma = 0, dot = 0;
  for (const v of values) {
    if (/\d,\d{1,2}\s*-?\)?$/.test(v.trim())) comma++;
    if (/\d\.\d{1,2}\s*-?\)?$/.test(v.trim())) dot++;
  }
  return comma > dot;
}

export type DateOrder = "MDY" | "DMY" | "YMD";
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, "0");
const valid = (y: number, m: number, d: number) => {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= last ? `${y}-${pad(m)}-${pad(d)}` : null;
};
const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

/** one date in the given order; month names ("Dec 3, 2026", "03-Dec-26") work in any order */
export function parseDate(raw: string, order: DateOrder): string | null {
  const s = raw.trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?(\s*[AP]M)?$/i, "");
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(s); // 20261203
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/. ]([A-Za-z]{3,4})[a-z]*\.?[-/. ,]+(\d{2,4})$/.exec(s); // 03-Dec-2026, 3 Dec 26
  if (m && MONTHS[m[2].toLowerCase()]) return valid(year(m[3]), MONTHS[m[2].toLowerCase()], +m[1]);
  m = /^([A-Za-z]{3,4})[a-z]*\.?[-/. ]+(\d{1,2}),?[-/. ]+(\d{2,4})$/.exec(s); // Dec 3, 2026
  if (m && MONTHS[m[1].toLowerCase()]) return valid(year(m[3]), MONTHS[m[1].toLowerCase()], +m[2]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s);
  if (!m) return null;
  return order === "DMY" ? valid(year(m[3]), +m[2], +m[1]) : valid(year(m[3]), +m[1], +m[2]);
}

/** the order that reads every value as a real date; ties favour month first (US banks) */
export function guessDateOrder(values: string[]): DateOrder {
  const ok = (o: DateOrder) => values.filter((v) => parseDate(v, o)).length;
  const mdy = ok("MDY"), dmy = ok("DMY");
  if (values.some((v) => /^\d{4}/.test(v.trim()))) return "YMD";
  return dmy > mdy ? "DMY" : "MDY";
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** RFC 4180 with the usual bank quirks: BOM, ; or tab separators, blank lines, quoted newlines */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, "");
  const firstLine = t.slice(0, t.search(/\r?\n/) === -1 ? t.length : t.search(/\r?\n/));
  const count = (c: string) => firstLine.split(c).length - 1;
  const sep = [",", ";", "\t", "|"].sort((a, b) => count(b) - count(a))[0];
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field.trim() === "") { quoted = true; field = ""; }
    else if (c === sep) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row.map((f) => f.trim()));
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row.map((f) => f.trim()));
  return rows;
}

export type CsvMapping = {
  hasHeader: boolean;
  date: number;
  description: number;
  /** one signed amount column, or separate money-out and money-in columns */
  amount: number | null;
  moneyOut: number | null;
  moneyIn: number | null;
  memo: number | null;
  dateOrder: DateOrder;
  decimalComma: boolean;
  /** card statements often show charges as positive: flip so money out is negative */
  flipSign: boolean;
};

const find = (h: string[], ...pats: RegExp[]) => {
  for (const p of pats) { const i = h.findIndex((x) => p.test(x)); if (i >= 0) return i; }
  return -1;
};

/** a starting mapping from the header row (or the shape of the data when there's no header) */
export function guessMapping(rows: string[][]): CsvMapping {
  const first = rows[0] ?? [];
  const second = rows[1] ?? first;
  const hasHeader = first.some((c) => /[a-z]{3,}/i.test(c)) && !first.some((c) => parseDate(c, "MDY") || parseDate(c, "DMY"));
  const h = hasHeader ? first.map((x) => x.toLowerCase()) : [];
  const sample = rows.slice(hasHeader ? 1 : 0, 50);
  const col = (i: number) => sample.map((r) => r[i] ?? "").filter(Boolean);
  let date = hasHeader ? find(h, /^(transaction |posted |posting )?date$/, /date/) : -1;
  if (date < 0) date = Math.max(0, second.findIndex((c) => parseDate(c, "MDY") || parseDate(c, "DMY")));
  let amount: number | null = hasHeader ? find(h, /^amount$/, /amount/, /^value$/) : -1;
  let moneyOut: number | null = hasHeader ? find(h, /debit|withdrawal|money out|paid out|^out$|outflow|charges?$/) : -1;
  let moneyIn: number | null = hasHeader ? find(h, /credit|deposit|money in|paid in|^in$|inflow|payments?$/) : -1;
  if (amount >= 0 && (moneyOut >= 0 || moneyIn >= 0) && moneyOut !== amount && moneyIn !== amount) {
    // "Amount" plus Debit/Credit columns: trust the separate columns only when both exist
    if (moneyOut >= 0 && moneyIn >= 0) amount = -1; else { moneyOut = -1; moneyIn = -1; }
  }
  if (amount < 0 && moneyOut < 0 && moneyIn < 0) {
    const mostlyMoney = (i: number) => { const v = col(i); return v.length > 0 && v.filter((x) => parseAmount(x, looksDecimalComma(v)) != null).length >= Math.ceil(v.length * 0.6); };
    const numeric = second.map((_, i) => i).filter((i) => i !== date && mostlyMoney(i));
    amount = numeric.length ? numeric[0] : null;
  }
  let description = hasHeader ? find(h, /^description$/, /description|payee|merchant|narrative|details|^name$|transaction$/) : -1;
  if (description < 0) {
    const texty = second.map((_, i) => i).filter((i) => i !== date && i !== amount && i !== moneyOut && i !== moneyIn);
    description = texty.sort((a, b) => col(b).join("").length - col(a).join("").length)[0] ?? 0;
  }
  const memo = hasHeader ? find(h, /memo|note|reference|^ref/) : -1;
  const amountCols = [amount, moneyOut, moneyIn].filter((x): x is number => x != null && x >= 0);
  return {
    hasHeader, date, description,
    amount: amount != null && amount >= 0 ? amount : null,
    moneyOut: moneyOut != null && moneyOut >= 0 ? moneyOut : null,
    moneyIn: moneyIn != null && moneyIn >= 0 ? moneyIn : null,
    memo: memo >= 0 && memo !== description ? memo : null,
    dateOrder: guessDateOrder(col(date)),
    decimalComma: looksDecimalComma(amountCols.flatMap(col)),
    flipSign: false,
  };
}

export function applyMapping(rows: string[][], m: CsvMapping): ParseResult {
  const lines: StatementLine[] = [];
  const errors: { row: number; message: string }[] = [];
  const body = rows.slice(m.hasHeader ? 1 : 0);
  body.forEach((r, i) => {
    const row = i + 1 + (m.hasHeader ? 1 : 0);
    const date = parseDate(r[m.date] ?? "", m.dateOrder);
    let cents: number | null;
    if (m.amount != null) cents = parseAmount(r[m.amount] ?? "", m.decimalComma);
    else {
      const out = m.moneyOut != null && (r[m.moneyOut] ?? "").trim() ? parseAmount(r[m.moneyOut], m.decimalComma) : 0;
      const inn = m.moneyIn != null && (r[m.moneyIn] ?? "").trim() ? parseAmount(r[m.moneyIn], m.decimalComma) : 0;
      cents = out == null || inn == null ? null : Math.abs(inn) - Math.abs(out);
    }
    const description = (r[m.description] ?? "").replace(/\s+/g, " ").trim();
    if (!date) return errors.push({ row, message: `"${(r[m.date] ?? "").slice(0, 30)}" isn't a date` });
    if (cents == null) return errors.push({ row, message: "the amount isn't a number" });
    if (cents === 0) return; // zero lines (holds, notes) carry nothing to the books
    lines.push({ row, date, amountCents: m.flipSign ? -cents : cents, description: (description || "(no description)").slice(0, 300), memo: m.memo != null ? (r[m.memo] || null)?.slice(0, 300) ?? null : null, bankId: null });
  });
  return { lines, errors, balance: null };
}

// ---------------------------------------------------------------------------
// OFX / QFX
// ---------------------------------------------------------------------------

const tag = (block: string, name: string) => {
  const m = new RegExp(`<${name}>([^<\\r\\n]*)`, "i").exec(block);
  return m ? m[1].trim().replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&apos;/g, "'").replace(/&quot;/g, '"') : null;
};
const ofxDate = (s: string | null) => (s && /^\d{8}/.test(s) ? valid(+s.slice(0, 4), +s.slice(4, 6), +s.slice(6, 8)) : null);

/** bank (STMTRS) and card (CCSTMTRS) statements; SGML (no closing tags) and XML both work */
export function parseOfx(text: string): ParseResult {
  const lines: StatementLine[] = [];
  const errors: { row: number; message: string }[] = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1).map((b) => b.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0]);
  blocks.forEach((b, i) => {
    const row = i + 1;
    const date = ofxDate(tag(b, "DTPOSTED")) ?? ofxDate(tag(b, "DTUSER"));
    const cents = parseAmount(tag(b, "TRNAMT") ?? "", /\d,\d{1,2}$/.test(tag(b, "TRNAMT") ?? ""));
    if (!date) return errors.push({ row, message: "no posted date" });
    if (cents == null) return errors.push({ row, message: "the amount isn't a number" });
    if (cents === 0) return;
    const name = tag(b, "NAME") ?? tag(b, "PAYEE") ?? "";
    const memo = tag(b, "MEMO");
    const description = (name || memo || "(no description)").replace(/\s+/g, " ").slice(0, 300);
    lines.push({ row, date, amountCents: cents, description, memo: name && memo && memo !== name ? memo.slice(0, 300) : null, bankId: tag(b, "FITID") });
  });
  const ledger = /<LEDGERBAL>([\s\S]*?)(<\/LEDGERBAL>|<AVAILBAL>|$)/i.exec(text)?.[1] ?? "";
  const bal = parseAmount(tag(ledger, "BALAMT") ?? "");
  return { lines, errors, balance: bal == null ? null : { cents: bal, date: ofxDate(tag(ledger, "DTASOF")) } };
}

// ---------------------------------------------------------------------------
// fingerprints and payee guesses
// ---------------------------------------------------------------------------

export const normalizeText = (s: string) => s.toUpperCase().replace(/\s+/g, " ").trim();

/**
 * The text to hash for a file line without a bank id. `n` counts identical lines within one file,
 * so two $5 coffees on the same day both survive, while re-importing the same file adds nothing.
 */
export function fingerprintInputs(accountKey: string, lines: StatementLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = [accountKey, l.date, l.amountCents, normalizeText(l.description)].join("|");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `${base}|${n}`;
  });
}

const NOISE = /\b(POS|PURCHASE|DEBIT|CREDIT|CARD|CHECKCARD|VISA|MC|ACH|ONLINE|PAYMENT|PMT|TRANSFER|XFER|RECURRING|PREAUTHORIZED|WITHDRAWAL|DEPOSIT|ELECTRONIC|AUTOPAY|SQ \*|TST\*|PP\*|PAYPAL \*)\b/g;

/** a readable payee from the bank's text: "POS PURCHASE STARBUCKS #1234 SEATTLE WA 12/01" → "Starbucks" */
export function guessPayee(description: string): string {
  const s = normalizeText(description)
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, " ")
    .replace(/[#*]\s*\d+/g, " ")
    .replace(/\b(X{2,}|\*{2,})\d+\b/g, " ")
    .replace(NOISE, " ")
    .replace(/\b[A-Z]{2}\s*$/, " ")
    .replace(/\b\d{3,}\b/g, " ")
    .replace(/[^A-Z0-9&' .-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = s.split(" ").filter((w) => w.length > 1 || /[A-Z0-9&]/.test(w)).slice(0, 3);
  const out = words.map((w) => (w.length <= 3 && /^[A-Z&]+$/.test(w) && !/^(THE|AND|OF)$/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(" ");
  return out || description.trim().slice(0, 40);
}
