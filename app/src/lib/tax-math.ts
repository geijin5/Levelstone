import { toScaled } from "@/lib/ledger/post";

/** Sales tax maths, shared by the server (services/sales-tax.ts) and the sales forms' preview. */

/** base × percent, to the cent, half away from zero; percent has up to 4 decimals */
export function taxOn(baseCents: number, percent: string | number): number {
  const n = BigInt(baseCents) * toScaled(Number(percent).toFixed(4));
  const d = 1_000_000n; // 100 (percent) × 10^4 (scale)
  const q = n / d, r = n % d;
  if (r === 0n) return Number(q);
  const up = (r < 0n ? -r : r) * 2n >= d;
  return Number(up ? (n < 0n ? q - 1n : q + 1n) : q);
}

/**
 * What tax is charged on: the taxable lines, less their share of the discount (a discount
 * lowers every line in proportion), plus shipping where the company taxes it.
 */
export function taxBase(lines: { amountCents: number; taxable: boolean }[], discountCents = 0, shippingCents = 0, taxShipping = false): number {
  const subtotal = lines.reduce((s, l) => s + l.amountCents, 0);
  const taxable = lines.reduce((s, l) => s + (l.taxable ? l.amountCents : 0), 0);
  const share = discountCents && subtotal > 0 ? Math.round((discountCents * taxable) / subtotal) : 0;
  return Math.max(0, taxable - share) + (taxShipping ? shippingCents : 0);
}

/** "6.2500" → "6.25" */
export const pct = (p: string | number) => String(Number(p));
