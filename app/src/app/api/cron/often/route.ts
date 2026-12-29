import { timingSafeEqual } from "node:crypto";
import { getBaseDb } from "@/lib/db/client";
import { syncAllSquareStock } from "@/lib/services/stock-square";
import { syncAllRewardsSquare } from "@/lib/services/rewards-square";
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
  // after the stock sync has read the new sales: punches and treats, and each member's Square profile
  const rewards = await syncAllRewardsSquare(base).catch((e: Error) => {
    console.error(`square rewards failed: ${e.message}`);
    return { written: 0, punches: 0, failures: 1 };
  });
  return Response.json({ stock, weather, rewards });
}
