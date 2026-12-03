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

