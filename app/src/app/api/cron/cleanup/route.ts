import { timingSafeEqual } from "node:crypto";
import { getBaseDb } from "@/lib/db/client";
import { cleanupAuth } from "@/lib/auth/service";
import { sweepPendingUploads } from "@/lib/services/attachments";
import { staleConnections } from "@/lib/services/bank-connections";
import { syncSquare } from "@/lib/services/square-feed";
import { squareConfigured } from "@/lib/banking/square";
import { runYearEnd } from "@/lib/services/year-end";
import { runOverdueReminders } from "@/lib/services/reminders";
import { runEstimatedTax } from "@/lib/services/estimated-tax";
import { runWeeklySummary } from "@/lib/services/weekly-summary";
import { syncAllSquareStock } from "@/lib/services/stock-square";
import { runRecurring } from "@/lib/services/recurring";
import { runLowStock } from "@/lib/services/purchase-orders";
import { appUrl } from "@/lib/auth/session";
import { setStatus } from "@/lib/services/server-setup";
import { runBirthdays } from "@/lib/services/rewards";
import { runCateringReminders } from "@/lib/services/catering-reminders";
import { runBreakEvenAlerts } from "@/lib/services/break-even-alerts";

/**
 * Daily housekeeping (vercel.json cron): expired sessions and links, old rate-limit windows,
 * processed webhook events older than 90 days, uploads started a day ago and never finished, and a
 * sync of any Square connection not synced in the last 12 hours, and the
 * year-end emails that are due (a review reminder a month before, the tax worksheet two days after),
 * overdue invoice reminders to customers, the quarterly estimated tax reminder, the weekly summary on Mondays, and recurring
 * transactions whose date has come, birthday treats, catering reminders for tomorrow's orders, and break-even alerts.
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("cron is not configured", { status: 503 });
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return new Response("unauthorized", { status: 401 });
  const base = await getBaseDb();
  const cleaned = { ...(await cleanupAuth(base)), pendingUploads: await sweepPendingUploads(base) };
  let bankSyncs = 0, bankFailures = 0;
  if (squareConfigured()) {
    for (const id of await staleConnections(base)) {
      try {
        const r = await syncSquare(base, id);
        if ("added" in r) bankSyncs++;
        else if (r.skipped === "error") bankFailures++;
      } catch (e) {
        bankFailures++;
        console.error(`daily Square sync failed: ${(e as Error).message}`);
      }
    }
  }
  // year-end emails due today: the review reminder and the tax worksheet pack (services/year-end.ts)
  const yearEnd = await runYearEnd(base).catch((e: Error) => {
    console.error(`year-end run failed: ${e.message}`);
    return { reviews: 0, packs: 0, failures: 1 };
  });
  const reminders = await runOverdueReminders(base).catch((e: Error) => {
    console.error(`overdue reminders failed: ${e.message}`);
    return { sent: 0, failures: 1 };
  });
  const estimatedTax = await runEstimatedTax(base).catch((e: Error) => {
    console.error(`estimated tax reminders failed: ${e.message}`);
    return { sent: 0, failures: 1 };
  });
  const recurring = await runRecurring(base).catch((e: Error) => {
    console.error(`recurring transactions failed: ${e.message}`);
    return { made: 0, sent: 0, failures: 1 };
  });
  const lowStock = await runLowStock(base, { appUrl: appUrl() }).catch((e: Error) => {
    console.error(`low stock alerts failed: ${e.message}`);
    return { sent: 0, failures: 1 };
  });
  // after recurring transactions, so the ones dated today are in the books
  // Square sales into Stock, for anyone who didn't open Stock today
  const stock = await syncAllSquareStock(base).catch((e: Error) => {
    console.error(`square stock failed: ${e.message}`);
    return { moves: 0, failures: 1 };
  });
  const weekly = await runWeeklySummary(base).catch((e: Error) => {
    console.error(`weekly summaries failed: ${e.message}`);
    return { sent: 0, failures: 1 };
  });
  const birthdays = await runBirthdays(base).catch((e: Error) => {
    console.error(`birthday emails failed: ${e.message}`);
    return { sent: 0, failures: 1 };
  });
  // for Settings, Server setup: when the daily job last ran
  await setStatus(base, "cron").catch(() => {});
  // the day before each catering order: the team's alert and the customer's reminder
  const catering = await runCateringReminders(base).catch((e: Error) => {
    console.error(`catering reminders failed: ${e.message}`);
    return { team: 0, customers: 0, failures: 1 };
  });
  const breakEven = await runBreakEvenAlerts(base).catch((e: Error) => {
    console.error(`break-even alerts failed: ${e.message}`);
    return { sent: 0, failures: 1 };
  });
  return Response.json({ ...cleaned, bankSyncs, bankFailures, yearEnd, reminders, estimatedTax, recurring, lowStock, weekly, stock, birthdays, catering, breakEven });
}
