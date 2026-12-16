/**
 * Posting engine: turns a validated document into balanced ledger entries.
 * Pure: no database, no clock. Rules from replica/architecture.md ("Posting rules").
 * The database independently rejects unbalanced transactions (ledger_balanced trigger).
 */

export type Entry = {
  accountId: string;
  debitCents: number;
  creditCents: number;
  lineNo?: number;
  contactId?: string | null;
  itemId?: string | null;
  memo?: string | null;
  /** sales tax lines: the rate charged, for the sales tax report */
  taxRateId?: string | null;
};

export class PostingError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// exact line maths: qty and rate have up to 4 decimals; amounts are whole cents
// ---------------------------------------------------------------------------

const SCALE = 10_000n; // 4 decimal places

/** "12.5" | 12.5 → 125000n (scaled by 10^4). Rejects more than 4 decimals. */
export function toScaled(value: string | number): bigint {
  const s = typeof value === "number" ? value.toString() : value.trim();
  const m = s.match(/^(-)?(\d*)(?:\.(\d{0,4}))?$/);
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) throw new PostingError(`not a number with up to 4 decimals: ${s}`, "bad_number");
  const whole = BigInt(m[2] || "0");
  const frac = BigInt(((m[3] ?? "") + "0000").slice(0, 4));
  const v = whole * SCALE + frac;
  return m[1] ? -v : v;
}

/** divide and round half away from zero */
function divRound(n: bigint, d: bigint): bigint {
  const q = n / d;
  const r = n % d;
  if (r === 0n) return q;
  const twice = (r < 0n ? -r : r) * 2n;
  if (twice >= (d < 0n ? -d : d)) return n < 0n !== d < 0n ? q - 1n : q + 1n;
  return q;
}

/** qty × rate(cents) → whole cents, rounded half away from zero, exactly */
export function lineAmountCents(qty: string | number, rateCents: string | number): number {
  return Number(divRound(toScaled(qty) * toScaled(rateCents), SCALE * SCALE));
}

// ---------------------------------------------------------------------------
// documents
// ---------------------------------------------------------------------------

export type SalesLine = {
  lineNo: number;
  incomeAccountId: string;
  amountCents: number; // already rounded
  itemId?: string | null;
  description?: string | null;
  taxRateId?: string | null;
};

export type InvoiceDoc = {
  arAccountId: string;
  contactId: string;
  lines: SalesLine[];
};

export function postInvoice(doc: InvoiceDoc): Entry[] {
  if (doc.lines.length === 0) throw new PostingError("An invoice needs at least one line", "no_lines");
  const total = doc.lines.reduce((s, l) => s + l.amountCents, 0);
  if (total < 0) throw new PostingError("An invoice total can't be negative. Use a credit memo.", "negative_total");
  const entries: Entry[] = [];
  for (const l of doc.lines) {
    if (l.amountCents === 0) continue;
    // income is a credit; a negative line (a discount line) debits income
    entries.push(
      l.amountCents > 0
        ? { accountId: l.incomeAccountId, debitCents: 0, creditCents: l.amountCents, lineNo: l.lineNo, contactId: doc.contactId, itemId: l.itemId, memo: l.description, taxRateId: l.taxRateId }
        : { accountId: l.incomeAccountId, debitCents: -l.amountCents, creditCents: 0, lineNo: l.lineNo, contactId: doc.contactId, itemId: l.itemId, memo: l.description, taxRateId: l.taxRateId },
    );
  }
  if (total > 0) entries.unshift({ accountId: doc.arAccountId, debitCents: total, creditCents: 0, contactId: doc.contactId });
  return assertBalanced(entries);
}

export type PaymentDoc = {
  arAccountId: string;
  depositToAccountId: string;
  contactId: string;
  amountCents: number;
};

/** customer payment: debit the deposit account (bank or Undeposited Funds), credit A/R */
export function postPayment(doc: PaymentDoc): Entry[] {
  if (doc.amountCents <= 0) throw new PostingError("Enter an amount received above zero", "bad_amount");
  return assertBalanced([
    { accountId: doc.depositToAccountId, debitCents: doc.amountCents, creditCents: 0, contactId: doc.contactId },
    { accountId: doc.arAccountId, debitCents: 0, creditCents: doc.amountCents, contactId: doc.contactId },
  ]);
}

export function assertBalanced(entries: Entry[]): Entry[] {
  let d = 0;
  for (const e of entries) {
    if (!Number.isSafeInteger(e.debitCents) || !Number.isSafeInteger(e.creditCents)) throw new PostingError("amounts must be whole cents", "not_cents");
    if ((e.debitCents === 0) === (e.creditCents === 0)) throw new PostingError("each entry is a debit or a credit", "bad_entry");
    d += e.debitCents - e.creditCents;
  }
  if (d !== 0) throw new PostingError(`entries are out of balance by ${d} cents`, "unbalanced");
  return entries;
}

// ---------------------------------------------------------------------------
// payment application
// ---------------------------------------------------------------------------

export type OpenDoc = { id: string; dueDate: string | null; txnDate: string; balanceCents: number };

/** spread an amount over open invoices, oldest due first (the default the Receive payment screen proposes) */
export function autoApply(amountCents: number, open: OpenDoc[]): { id: string; amountCents: number }[] {
  const sorted = [...open].sort((a, b) => (a.dueDate ?? a.txnDate).localeCompare(b.dueDate ?? b.txnDate) || a.txnDate.localeCompare(b.txnDate));
  const out: { id: string; amountCents: number }[] = [];
  let left = amountCents;
  for (const d of sorted) {
    if (left <= 0) break;
    const a = Math.min(left, d.balanceCents);
    if (a > 0) out.push({ id: d.id, amountCents: a });
    left -= a;
  }
  return out;
}

/** invoice status from its numbers; overdue is computed at read time from the due date */
export function invoiceStatus(totalCents: number, balanceCents: number, sent: boolean): "open" | "sent" | "partial" | "paid" {
  if (balanceCents === 0 && totalCents > 0) return "paid";
  if (balanceCents < totalCents) return "partial";
  return sent ? "sent" : "open";
}

/** due date from terms: Net N days, or day-of-month (next occurrence after the invoice date) */
export function dueDateFromTerms(txnDate: string, terms: { dueDays: number | null; dayOfMonthDue: number | null }): string {
  const [y, m, d] = txnDate.split("-").map(Number);
  if (terms.dueDays != null) {
    const dt = new Date(Date.UTC(y, m - 1, d + terms.dueDays));
    return dt.toISOString().slice(0, 10);
  }
  const dom = terms.dayOfMonthDue ?? d;
  const lastDay = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  let yy = y, mm = m;
  if (d >= Math.min(dom, lastDay(y, m))) { mm += 1; if (mm > 12) { mm = 1; yy += 1; } }
  const day = Math.min(dom, lastDay(yy, mm));
  return `${yy}-${String(mm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
