import type { Queryable } from "@/lib/db/core";
import { MILEAGE_KEY, STANDARD_LAYOUT, isStandard, parseLayout, plLayoutSchema, type PlLayout } from "@/lib/reports/pl-layout";
import { UserError } from "./lists";
import { centsFor, mileageSummary, milesText, rangeText, rateText, ratesText } from "./mileage";
import type { PlCustom } from "./reports";

/** the one saved_reports row that holds the company's profit and loss layout */
const NAME = "Profit and loss layout";
const KEY = "profit-and-loss";

export async function getPlLayout(db: Queryable, companyId: string): Promise<PlLayout> {
  const r = await db.query<{ params: unknown }>(`select params from saved_reports where company_id = $1 and report_key = $2 and name = $3`, [companyId, KEY, NAME]);
  return r.rows[0] ? parseLayout(r.rows[0].params) : STANDARD_LAYOUT;
}

/** saves the layout (only accounts of this company's books); the standard layout removes the row */
export async function savePlLayout(db: Queryable, companyId: string, userId: string, input: unknown): Promise<PlLayout> {
  const layout = plLayoutSchema.parse(input);
  const ids = [...new Set([...layout.hidden, ...layout.pinned, ...Object.keys(layout.labels).filter((k) => k !== MILEAGE_KEY)])];
  if (ids.length) {
    const found = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and id = any($2::uuid[])`, [companyId, ids])).rows.length;
    if (found !== ids.length) throw new UserError("Some of those accounts aren't in these books any more. Reload the page and try again.");
  }
  if (isStandard(layout)) {
    await resetPlLayout(db, companyId);
    return STANDARD_LAYOUT;
  }
  const r = await db.query(
    `insert into saved_reports (company_id, name, report_key, params, created_by, is_shared)
     values ($1, $2, $3, $4::jsonb, $5, true)
     on conflict (company_id, name) do update set params = excluded.params, report_key = excluded.report_key, updated_at = now()
     returning id`,
    [companyId, NAME, KEY, JSON.stringify(layout), userId],
  );
  if (!r.rows.length) throw new UserError("You can't change the report layout.");
  return layout;
}

export async function resetPlLayout(db: Queryable, companyId: string): Promise<void> {
  await db.query(`delete from saved_reports where company_id = $1 and report_key = $2 and name = $3`, [companyId, KEY, NAME]);
}

/** what profitAndLoss applies for a period: the layout, with the mileage line worked out from the log */
export async function plCustomFor(db: Queryable, companyId: string, from: string, to: string, layout?: PlLayout): Promise<PlCustom | undefined> {
  const l = layout ?? (await getPlLayout(db, companyId));
  if (isStandard(l)) return undefined;
  const custom: PlCustom = { title: l.title, hidden: l.hidden, pinned: l.pinned, labels: l.labels, showZero: l.showZero };
  if (l.mileage) {
    const m = await mileageSummary(db, companyId, from, to);
    const name = l.labels[MILEAGE_KEY] || "Mileage";
    const how = m.used.length > 1 ? `${milesText(m.miles)} of business trips in the mileage log: ${ratesText(m)}, each trip at the rate on its date` : `${milesText(m.miles)} of business trips in the mileage log, at ${ratesText(m)}`;
    const note = `${name}: ${how}. It's worked out from the log, not posted in your books, so it's in this report's totals but not the balance sheet's.`;
    custom.extraExpenses = l.mileageByRate && m.used.length
      ? m.used.map((u, i) => ({ key: `${MILEAGE_KEY}:${u.cents}`, label: `${name}: ${milesText(u.miles)} at ${rateText(u.cents)}, ${rangeText(u.from, u.to)}`, cents: centsFor(u.miles, u.cents), note: i === 0 ? note : "" }))
      : [{ key: MILEAGE_KEY, label: name, cents: m.cents, note }];
  }
  return custom;
}
