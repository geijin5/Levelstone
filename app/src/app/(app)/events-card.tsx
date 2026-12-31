import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { appContext } from "@/lib/context";
import { comingUp } from "@/lib/services/local-events";
import { Card, formatDate } from "@/components/ui";

/** events in the next week, on Home (staff included) */
export async function EventsCard() {
  const { db, company, today } = await appContext();
  const events = await comingUp(db, company.id, today).catch(() => []);
  if (!events.length) return null;
  const wd = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" });
  const day = (s: string) => (s <= today ? "Today" : wd(s));
  return (
    <Card title="Coming up" className="mb-6">
      <ul className="flex flex-col gap-2 text-sm" aria-label="Events coming up">
        {events.map((e) => (
          <li key={e.id} className="flex items-start gap-2">
            <CalendarDays aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
            <span><strong>{e.name}</strong>: {e.start_date === e.end_date ? `${day(e.start_date)}, ${formatDate(e.start_date)}` : `${day(e.start_date)} ${formatDate(e.start_date)} to ${wd(e.end_date)} ${formatDate(e.end_date)}`}{e.location ? `, near ${e.location}` : ""}{e.notes ? <span className="block text-muted">{e.notes}</span> : null}</span>
          </li>
        ))}
      </ul>
      {company.role !== "staff" && <Link href="/reports/events" className="mt-3 inline-block text-sm text-accent underline">Events calendar</Link>}
    </Card>
  );
}
