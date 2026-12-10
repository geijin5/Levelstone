import { z } from "zod";

/**
 * A company's own profit and loss layout (Reports → Profit and loss → Customize): its title, which
 * accounts it leaves out (with their sub-accounts, and from the totals), names for rows, whether
 * accounts with no activity still show, and a Mileage line from the mileage log (optionally one line
 * per rate, with its miles, for when the rate changed during the year). Stored as one
 * saved_reports row; the year-end pack and the CSV export use it too.
 */
export type PlLayout = {
  title: string | null;
  hidden: string[];
  /** accounts that show even with nothing in the period */
  pinned: string[];
  labels: Record<string, string>;
  showZero: boolean;
  mileage: boolean;
  /** the mileage line split into one line per rate, each with its miles and rate */
  mileageByRate: boolean;
};

/** the key in `labels` for the Mileage line's own name */
export const MILEAGE_KEY = "mileage";
export const STANDARD_LAYOUT: PlLayout = { title: null, hidden: [], pinned: [], labels: {}, showZero: false, mileage: false, mileageByRate: false };

const uuid = z.string().uuid();
export const plLayoutSchema = z.object({
  title: z.string().trim().max(80, "Keep the title under 80 characters").nullish().transform((v) => v || null),
  hidden: z.array(uuid).max(1000).default([]),
  pinned: z.array(uuid).max(1000).default([]),
  labels: z.record(z.string(), z.string().trim().max(80, "Keep each name under 80 characters")).default({})
    .refine((o) => Object.keys(o).every((k) => k === MILEAGE_KEY || uuid.safeParse(k).success), "Unknown row")
    .transform((o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v))),
  showZero: z.boolean().default(false),
  mileage: z.boolean().default(false),
  mileageByRate: z.boolean().default(false),
});

/** a stored layout, or the standard one if it's missing or unreadable */
export function parseLayout(x: unknown): PlLayout {
  const r = plLayoutSchema.safeParse(x ?? {});
  return r.success ? r.data : STANDARD_LAYOUT;
}

export const isStandard = (l: PlLayout) => !l.title && !l.hidden.length && !l.pinned.length && !Object.keys(l.labels).length && !l.showZero && !l.mileage && !l.mileageByRate;
