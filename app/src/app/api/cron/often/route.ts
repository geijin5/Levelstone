import { timingSafeEqual } from "node:crypto";
import { getBaseDb } from "@/lib/db/client";
import { syncAllSquareStock } from "@/lib/services/stock-square";
import { cleanUpSquareRewards } from "@/lib/services/square-rewards-cleanup";
import { syncAllWeather } from "@/lib/services/weather";

/**
 * The quick job, every 15 minutes: Square sales into Stock (which sends any "sold out" alerts and
 * keeps the website menu right), and the weather where it's a few hours old. Same secret as the daily job.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("cron is not configured", { status: 503 });
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return new Response("unauthorized", { status: 401 });
  const base = await getBaseDb();
  const stock = await syncAllSquareStock(base, { staleMs: 10 * 60_000 }).catch((e: Error) => {
    console.error(`square stock failed: ${e.message}`);
    return { moves: 0, failures: 1 };
  });
  const weather = await syncAllWeather(base).catch((e: Error) => {
    console.error(`weather failed: ${e.message}`);
    return { synced: 0, failures: 1 };
  });
  // the rewards club was taken out: what it wrote in Square is taken back out, a little at a time
  const rewardsCleanup = await cleanUpSquareRewards(base).catch((e: Error) => {
    console.error(`square rewards clean-up failed: ${e.message}`);
    return { done: 0, failures: 1 };
  });
  return Response.json({ stock, weather, rewardsCleanup });
}
