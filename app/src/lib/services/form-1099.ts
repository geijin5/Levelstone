import "server-only";
import type { Queryable } from "@/lib/db/core";
import { decryptField } from "@/lib/crypto/secrets";

/**
 * The 1099 summary: what you paid each vendor marked "Gets a 1099" in a calendar year, the way
 * the 1099-NEC counts it. Payments by check, cash or bank transfer count; card payments don't
 * (the card company reports those on a 1099-K), so they're shown but left out of the total.
 * A refund from the vendor (a deposit or card credit from them) is not subtracted: the IRS form
 * is for amounts paid, and refunds are rare enough to handle by hand.
 *
 * Threshold: $600 for payments through 2025, $2,000 from 2026 (the 2025 tax law raised it).
 */
export const thresholdCents = (year: number) => (year >= 2026 ? 200_000 : 60_000);

export type Row1099 = {
  id: string; name: string; legal_name: string | null; tax_id_on_file: boolean; tax_id_masked: string | null; address_on_file: boolean;
  counted_cents: number; card_cents: number; needs_form: boolean; missing: string[];
};

export async function summary1099(db: Queryable, companyId: string, year: number): Promise<{ year: number; thresholdCents: number; rows: Row1099[] }> {
  const r = await db.query<{ id: string; display_name: string; company_name: string | null; given_name: string | null; family_name: string | null; tax_id: string | null;
    billing_address: Record<string, string> | null; counted: string; card: string }>(
    `select c.id, c.display_name, c.company_name, c.given_name, c.family_name, c.tax_id, c.billing_address,
            coalesce(sum(t.total_cents) filter (where a.account_type <> 'credit_card'), 0)::text as counted,
            coalesce(sum(t.total_cents) filter (where a.account_type = 'credit_card'), 0)::text as card
       from contacts c
       left join transactions t on t.contact_id = c.id and t.voided_at is null and t.status <> 'draft'
            and t.txn_type in ('bill_payment','expense','check','cc_charge')
            and t.txn_date between make_date($2, 1, 1) and make_date($2, 12, 31)
       left join accounts a on a.id = t.account_id
      where c.company_id = $1 and c.kind = 'vendor' and c.track_1099
      group by c.id
      order by lower(c.display_name)`,
    [companyId, year],
  );
  const limit = thresholdCents(year);
  const rows = r.rows.map((v): Row1099 => {
    const tax = decryptField(v.tax_id);
    const a = v.billing_address ?? {};
    const addressOk = !!(a.line1 && a.city && a.region && a.postal);
    const counted = Number(v.counted);
    const needs = counted >= limit;
    const missing = [!tax && "tax ID", !addressOk && "address"].filter(Boolean) as string[];
    return {
      id: v.id, name: v.display_name,
      legal_name: v.company_name || [v.given_name, v.family_name].filter(Boolean).join(" ") || null,
      tax_id_on_file: !!tax, tax_id_masked: tax ? `•••${tax.replace(/\D/g, "").slice(-4)}` : null, address_on_file: addressOk,
      counted_cents: counted, card_cents: Number(v.card), needs_form: needs, missing: needs ? missing : [],
    };
  });
  return { year, thresholdCents: limit, rows };
}

/** for your tax preparer: one row per vendor (tax IDs masked to the last four) */
export function csv1099(s: Awaited<ReturnType<typeof summary1099>>, company: string): string {
  const q = (x: string) => (/[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x);
  const money = (c: number) => (c / 100).toFixed(2);
  const lines = [
    [`${company} 1099 summary, ${s.year}`], [`Vendors paid ${money(s.thresholdCents)} or more by check, cash or bank transfer need a 1099-NEC. Card payments are left out.`], [],
    ["Vendor", "Legal name", "Tax ID (last 4)", "Paid by check, cash or transfer", "Paid by card (not counted)", "Needs a 1099-NEC", "Missing"],
    ...s.rows.map((r) => [r.name, r.legal_name ?? "", r.tax_id_masked ?? "", money(r.counted_cents), money(r.card_cents), r.needs_form ? "Yes" : "No", r.missing.join(", ")]),
  ];
  return lines.map((l) => l.map(q).join(",")).join("\r\n") + "\r\n";
}
