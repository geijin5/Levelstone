import Link from "next/link";
import { appContext } from "@/lib/context";
import { breakEven } from "@/lib/services/money-plans";
import { Card, formatMoney } from "@/components/ui";

/** Home: each open shop against its daily break-even, once the owner has added fixed costs */
export async function BreakEvenCard() {
  const { db, company, today } = await appContext();
  if (company.role === "staff" || company.role === "time_only") return null;
  const be = await breakEven(db, company.id, today);
  const open = be.shops.filter((s) => s.daily_cents != null);
  if (!be.has_costs || !open.length) return null;
  return (
    <Card title="Break-even" action={<Link href="/reports/break-even" className="text-sm text-accent underline">Details</Link>} className="mb-6">
      <ul className="flex flex-col gap-2 text-sm">
        {open.map((s) => {
          const ahead = s.mtd_sales_cents - s.mtd_needed_cents;
          return (
            <li key={s.location_id ?? "all"} className="flex flex-wrap justify-between gap-x-4">
              <span><strong>{s.name}</strong> needs {formatMoney(s.daily_cents!)} a day · yesterday {formatMoney(s.yesterday_cents)}{s.yesterday_cents >= s.daily_cents! ? " ✓" : ""}</span>
              <span className={ahead < 0 ? "text-danger" : "text-muted"}>{ahead >= 0 ? `${formatMoney(ahead)} ahead` : `${formatMoney(-ahead)} behind`} this month</span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
