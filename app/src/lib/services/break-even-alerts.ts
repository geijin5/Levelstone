import "server-only";
import type { BaseDb } from "@/lib/db/core";
import { companyToday } from "./company";
import { notify, type Deps } from "./alerts";
import { breakEven } from "./money-plans";

/**
 * Each morning: a shop further behind its break-even for the month (through yesterday) than the
 * owner set gets an alert, at most once a week per shop. Staff never get these (alerts.ts).
 */
const addDays = (s: string, n: number) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const usd = (c: number) => `$${Math.round(c / 100).toLocaleString("en-US")}`;

export async function runBreakEvenAlerts(base: BaseDb, opts: { now?: Date } & Deps = {}): Promise<{ sent: number; failures: number }> {
  const now = opts.now ?? new Date();
  const cos = (await base.query<{ company_id: string; timezone: string; alert_behind_cents: string }>(
    `select p.company_id, c.timezone, p.alert_behind_cents::text from money_plans p join companies c on c.id = p.company_id where p.alert_behind_cents is not null`)).rows;
  let sent = 0, failures = 0;
  for (const c of cos) {
    try {
      const today = companyToday({ timezone: c.timezone }, now), yesterday = addDays(today, -1);
      if (yesterday.slice(0, 7) !== today.slice(0, 7)) continue;   // the 1st: a new month, nothing to be behind on yet
      const be = await breakEven(base, c.company_id, yesterday);
      if (!be.has_costs) continue;
      const limit = Number(c.alert_behind_cents);
      for (const s of be.shops) {
        if (s.daily_cents == null) continue;
        const behind = s.mtd_needed_cents - s.mtd_sales_cents;
        if (behind < limit) continue;
        const key = s.location_id ?? "all";
        const claimed = (await base.query(
          `insert into break_even_alerts (company_id, shop, last_sent_on) values ($1,$2,$3)
           on conflict (company_id, shop) do update set last_sent_on = $3 where break_even_alerts.last_sent_on <= $3::date - 7 returning shop`,
          [c.company_id, key, today])).rows.length;
        if (!claimed) continue;
        const left = Math.max(0, s.month_needed_cents - s.mtd_sales_cents);
        const daysLeft = Math.max(1, Math.round(s.open_days * (1 - Number(yesterday.slice(8, 10)) / Number(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate()))));
        await notify(base, c.company_id, "break_even", {
          title: `${s.name} is ${usd(behind)} behind break-even this month`,
          lines: [
            `Sold ${usd(s.mtd_sales_cents)} so far; ${usd(s.mtd_needed_cents)} was needed by yesterday`,
            `To finish the month even: about ${usd(left / daysLeft)} a day for the ${daysLeft} open days left (usually ${usd(s.daily_cents)})`,
          ],
          href: "/reports/break-even",
        }, opts);
        sent++;
      }
    } catch (e) {
      failures++;
      console.error(`break-even alerts ${c.company_id}: ${(e as Error).message}`);
    }
  }
  return { sent, failures };
}
