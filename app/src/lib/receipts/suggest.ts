import type { Queryable } from "@/lib/db/core";
import type { RawReading } from "./read";

/** What the form can be filled in with; anything doubtful is null. */
export type ReceiptSuggestion = {
  merchant: string | null;
  totalCents: number | null;
  date: string | null;
  vendor: { id: string; name: string } | null;
  /** the category this vendor's last expense used */
  categoryId: string | null;
  note: string | null;
};

const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** letters and digits only, without "Inc", "LLC" and store numbers, so "LOWE'S #1234" finds "Lowes" */
export const vendorKey = (s: string) =>
  s.normalize("NFKD").toLowerCase().replace(/[̀-ͯ'’]/g, "").replace(/#\s*\d+/g, " ").replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(inc|llc|ltd|corp|co|company|store|the)\b/g, " ").replace(/\s+/g, " ").trim();

export function matchVendor<T extends { name: string }>(merchant: string, vendors: T[]): T | null {
  const m = vendorKey(merchant);
  if (!m) return null;
  const keyed = vendors.map((v) => ({ v, k: vendorKey(v.name) })).filter((x) => x.k);
  const same = keyed.filter((x) => x.k === m);
  if (same.length) return same[0].v;
  // whole words at the start, either way round: "home depot" and "home depot pro"
  const near = keyed.filter((x) => Math.min(x.k.length, m.length) >= 4 && (m.startsWith(`${x.k} `) || x.k.startsWith(`${m} `)));
  return near.length === 1 ? near[0].v : null;
}

/** a reading is a guess: keep only what makes sense, and say why a part was left out */
export function cleanReading(raw: RawReading, today: string): Pick<ReceiptSuggestion, "merchant" | "totalCents" | "date" | "note"> {
  if (!raw.is_receipt) return { merchant: null, totalCents: null, date: null, note: "That doesn’t look like a receipt, so nothing was filled in." };
  const t = (raw.total ?? "").replace(/[$,\s]/g, "");
  let totalCents = /^\d{1,7}(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
  if (!totalCents) totalCents = null;
  let note: string | null = null;
  const currency = raw.currency?.trim().toUpperCase();
  if (totalCents && currency && currency !== "USD") {
    note = `The total is in ${/^[A-Z]{3}$/.test(currency) ? currency : "another currency"}. Enter what your bank charged in dollars.`;
    totalCents = null;
  }
  let date = raw.date && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) && !Number.isNaN(Date.parse(`${raw.date}T00:00:00Z`)) && addDays(raw.date, 0) === raw.date ? raw.date : null;
  // a misread year puts an expense in the wrong books
  if (date && (date > addDays(today, 1) || date < addDays(today, -730))) date = null;
  return { merchant: raw.merchant?.replace(/\s+/g, " ").trim().slice(0, 100) || null, totalCents, date, note };
}

export async function suggestFromReceipt(db: Queryable, companyId: string, raw: RawReading, today: string): Promise<ReceiptSuggestion> {
  const c = cleanReading(raw, today);
  let vendor: ReceiptSuggestion["vendor"] = null, categoryId: string | null = null;
  if (c.merchant) {
    const vendors = (await db.query<{ id: string; name: string }>(`select id, display_name as name from contacts where company_id = $1 and kind = 'vendor' and is_active order by lower(display_name)`, [companyId])).rows;
    vendor = matchVendor(c.merchant, vendors);
    if (vendor) {
      categoryId = (await db.query<{ id: string }>(
        `select a.id from transactions t join transaction_lines l on l.transaction_id = t.id join accounts a on a.id = l.account_id
          where t.company_id = $1 and t.contact_id = $2 and t.txn_type in ('expense','bill') and t.voided_at is null and l.line_kind = 'category' and a.is_active
          order by t.txn_date desc, t.created_at desc, l.line_no limit 1`,
        [companyId, vendor.id],
      )).rows[0]?.id ?? null;
    }
  }
  return { ...c, vendor, categoryId };
}
