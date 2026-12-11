/** Pure formatting and parsing helpers: safe on the server and the client. */

/** cents (integer) → "$1,234.50"; negatives in accounting style "($1,234.50)" */
export function formatMoney(
  cents: number | bigint,
  { currency = "USD", locale = "en-US", accounting = true, showCurrency = true } = {},
) {
  const n = Number(cents) / 100;
  return new Intl.NumberFormat(locale, {
    style: showCurrency ? "currency" : "decimal",
    currency,
    currencySign: accounting ? "accounting" : "standard",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

/** "1,234.5" / "$1234.50" / "(12.00)" / "-12" → cents, or null if not a number */
export function parseMoney(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const negative = /^\(.*\)$/.test(t) || t.startsWith("-");
  const digits = t.replace(/[^0-9.]/g, "");
  if (!/^\d*\.?\d*$/.test(digits) || digits === "" || digits === ".") return null;
  const [whole, frac = ""] = digits.split(".");
  const cents = Number(whole || "0") * 100 + Number((frac + "00").slice(0, 2));
  return negative ? -cents : cents;
}

/**
 * Arithmetic in an amount field: "12.50*3" → 37.5, "(40+8)/2" → 24, "$1,200 - 15%"-free plain maths.
 * Only numbers, + - * / and brackets; anything else returns null. Exact enough for money: the result
 * is rounded to 4 decimals. A plain number (no operator) also returns null, so callers leave it alone.
 */
export function evalAmount(text: string): number | null {
  const src = text.replace(/[$,\s]/g, "").replace(/[×x]/g, "*").replace(/÷/g, "/");
  // "(12.00)" is an accountant's negative, not a sum: parseMoney reads it
  if (/^\(-?[\d.]+\)$/.test(src)) return null;
  if (!/^[\d.+\-*/()]+$/.test(src) || !/\d[+\-*/(]|[)*/]/.test(src.replace(/^[-+]/, ""))) return null;
  let i = 0;
  const peek = () => src[i];
  function num(): number {
    if (peek() === "(") {
      i++;
      const v = expr();
      if (peek() !== ")") throw new Error("bracket");
      i++;
      return v;
    }
    if (peek() === "-") { i++; return -num(); }
    if (peek() === "+") { i++; return num(); }
    const m = src.slice(i).match(/^\d*\.?\d+|^\d+\./);
    if (!m) throw new Error("number");
    i += m[0].length;
    return Number(m[0]);
  }
  function term(): number {
    let v = num();
    while (peek() === "*" || peek() === "/") {
      const op = src[i++];
      const r = num();
      if (op === "/" && r === 0) throw new Error("divide by zero");
      v = op === "*" ? v * r : v / r;
    }
    return v;
  }
  function expr(): number {
    let v = term();
    while (peek() === "+" || peek() === "-") {
      const op = src[i++];
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  try {
    const v = expr();
    if (i !== src.length || !Number.isFinite(v)) return null;
    return Math.round(v * 10_000) / 10_000;
  } catch {
    return null;
  }
}

/** the result of evalAmount as text for the field: whole numbers plain, otherwise at least 2 decimals */
export function amountText(v: number): string {
  if (Number.isInteger(v)) return String(v);
  const s = v.toFixed(4).replace(/0+$/, "");
  const decimals = s.split(".")[1]?.length ?? 0;
  return decimals < 2 ? v.toFixed(2) : s;
}

/**
 * Accounting dates are calendar days, not instants: the value is an ISO "YYYY-MM-DD" string,
 * never a Date or timestamp (architecture.md: "Accounting dates are `date`").
 */
export type ISODate = string;

const pad = (n: number) => String(n).padStart(2, "0");
export const toISO = (d: Date): ISODate => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromISO = (s: ISODate) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d); // local midnight, so the calendar shows the same day everywhere
};
export const formatDate = (s: ISODate | null) => {
  if (!s) return "";
  const [y, m, d] = s.split("-");
  return `${m}/${d}/${y}`;
};
/** accepts 1/5/2026, 01/05/26, 2026-01-05 */
export function parseDate(text: string): ISODate | null {
  const t = text.trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) return valid(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
  return null;
}
function valid(y: number, mo: number, d: number): ISODate | null {
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? toISO(dt) : null;
}

