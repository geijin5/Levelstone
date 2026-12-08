import { actionContext } from "@/lib/context";
import { listTrips, mileageCsv, mileageSummary } from "@/lib/services/mileage";

/** the mileage log for a period as CSV: /expenses/mileage/export?from=2026-01-01&to=2026-12-31 */
export async function GET(req: Request) {
  const { db, company } = await actionContext("read");
  const u = new URL(req.url).searchParams;
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const from = u.get("from") ?? "", to = u.get("to") ?? "";
  if (!iso.test(from) || !iso.test(to) || from > to) return new Response("Choose a period", { status: 400 });
  const [trips, sum] = await Promise.all([listTrips(db, company.id, from, to), mileageSummary(db, company.id, from, to)]);
  const csv = mileageCsv(trips, sum.rateCents, `${company.name} mileage log, ${from} to ${to}`);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="Mileage-${from}-to-${to}.csv"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    },
  });
}
