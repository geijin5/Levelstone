import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { INVOICE_COLORS } from "@/lib/brand";
import { UserError } from "./lists";

/**
 * Invoice style: one per company (the default form_styles row), used on invoices, sales receipts,
 * credit memos, payment receipts and statements: the PDF and the emails that carry them.
 */
export type DocStyle = {
  accent: string | null;           // a #rrggbb colour, or null for plain greys
  showLogo: boolean;
  showAddress: boolean;            // the business's address under its name
  showContact: boolean;            // the business's email and phone
  showQtyRate: boolean;            // Qty and Rate columns; off: Description and Amount only
  showTerms: boolean;
  footer: string | null;           // e.g. "Make checks payable to …"
};

export const DEFAULT_STYLE: DocStyle = { accent: null, showLogo: true, showAddress: true, showContact: true, showQtyRate: true, showTerms: true, footer: null };

export const styleInput = z.object({
  accent: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, `Pick a colour, or enter one like ${INVOICE_COLORS[1].hex}`).nullable().transform((v) => v?.toLowerCase() ?? null),
  showLogo: z.boolean(), showAddress: z.boolean(), showContact: z.boolean(), showQtyRate: z.boolean(), showTerms: z.boolean(),
  footer: z.string().trim().max(500, "Keep the footer under 500 characters").nullable().optional().transform((v) => v || null),
});

const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);

export async function getDocStyle(db: Queryable, companyId: string): Promise<DocStyle> {
  const r = (await db.query<{ accent_color: string | null; fields: Record<string, unknown> }>(
    `select accent_color, fields from form_styles where company_id = $1 and is_default`, [companyId],
  )).rows[0];
  if (!r) return DEFAULT_STYLE;
  const f = r.fields ?? {};
  return {
    accent: r.accent_color && /^#[0-9a-f]{6}$/i.test(r.accent_color) ? r.accent_color : null,
    showLogo: bool(f.showLogo, true), showAddress: bool(f.showAddress, true), showContact: bool(f.showContact, true),
    showQtyRate: bool(f.showQtyRate, true), showTerms: bool(f.showTerms, true),
    footer: typeof f.footer === "string" && f.footer.trim() ? f.footer.slice(0, 500) : null,
  };
}

/** WCAG contrast of a colour against white: the colour is text on white paper, and a button behind white text */
export function contrastOnWhite(hex: string): number {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  return 1.05 / (lum + 0.05);
}

export async function saveDocStyle(db: Queryable, companyId: string, raw: z.input<typeof styleInput>): Promise<void> {
  const s = styleInput.parse(raw);
  if (s.accent && contrastOnWhite(s.accent) < 4.5) throw new UserError("That colour is too light to read on white. Pick a darker one.", "accent");
  const fields = JSON.stringify({ showLogo: s.showLogo, showAddress: s.showAddress, showContact: s.showContact, showQtyRate: s.showQtyRate, showTerms: s.showTerms, footer: s.footer });
  const up = await db.query(`update form_styles set accent_color = $2, fields = $3::jsonb, updated_at = now() where company_id = $1 and is_default returning id`, [companyId, s.accent, fields]);
  if (up.rows.length) return;
  const ins = await db.query(
    `insert into form_styles (company_id, name, is_default, accent_color, fields) values ($1, 'Standard', true, $2, $3::jsonb) on conflict do nothing returning id`, [companyId, s.accent, fields],
  );
  if (!ins.rows.length) throw new UserError("Your style couldn't be saved. Try again.");
}

/** a link or button colour for emails: the chosen accent, else the app's */
export const emailAccent = (s: DocStyle, fallback: string) => s.accent ?? fallback;
