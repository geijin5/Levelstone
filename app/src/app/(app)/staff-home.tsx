import Link from "next/link";
import { BookOpen, CalendarDays, ClipboardCheck, GraduationCap, ListChecks, ScanLine, ShoppingCart } from "lucide-react";
import { appContext } from "@/lib/context";
import { listLocations } from "@/lib/services/locations";
import { checklistsToday } from "@/lib/services/checklists";
import { listOrders } from "@/lib/services/catering";
import { lowStock } from "@/lib/services/stock";
import { myTraining } from "@/lib/services/training";
import { openNotes } from "@/lib/services/shift-notes";
import { fundraisersOn } from "@/lib/services/fundraisers";
import { EventsCard } from "./events-card";
import { ShiftNotes } from "./shift-notes";
import { Card, buttonStyles, cn, formatDate } from "@/components/ui";

const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const time = (t: string | null) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return ` at ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };

/** Home for shop staff: the day's jobs, nothing about money */
export async function StaffHome() {
  const { db, company, today, user } = await appContext();
  const locations = (await listLocations(db, company.id)).filter((l) => l.is_active);
  const shops = locations.length ? locations.map((l) => ({ id: l.id as string | null, name: l.name })) : [{ id: null, name: "" }];
  const [lists, orders, low, training, notes, fundraisers] = await Promise.all([
    Promise.all(shops.map(async (s) => ({ shop: s, lists: await checklistsToday(db, company.id, { locationId: s.id, date: today }) }))),
    listOrders(db, company.id, { from: today, to: shift(today, 7) }),
    lowStock(db, company.id),
    myTraining(db, company.id, user.id),
    openNotes(db, company.id, user.id, { recentDone: true }),
    fundraisersOn(db, company.id, today),
  ]);
  const trained = training.filter((t) => t.done_at).length;
  const big = cn(buttonStyles({ variant: "secondary" }), "h-14 text-base");

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="grid grid-cols-2 gap-3">
        <Link href="/stock/scan" className={big}><ScanLine aria-hidden className="size-5" />Scan stock</Link>
        <Link href="/checklists" className={big}><ClipboardCheck aria-hidden className="size-5" />Checklists</Link>
        <Link href="/stock/count" className={big}><ListChecks aria-hidden className="size-5" />Weekly count</Link>
        <Link href="/stock/shopping" className={big}><ShoppingCart aria-hidden className="size-5" />Shopping list</Link>
        <Link href="/recipes" className={big}><BookOpen aria-hidden className="size-5" />Recipes</Link>
      </div>
      {training.length > 0 && trained < training.length && (
        <Link href="/training" className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4 hover:bg-surface-sunken">
          <span className="flex items-center gap-2 font-semibold"><GraduationCap aria-hidden className="size-5" />Your training</span>
          <span className="text-sm">{trained} of {training.length} done</span>
        </Link>
      )}

      <EventsCard />
      {fundraisers.map((f) => (
        <div key={f.id} role="note" className="rounded-lg border border-accent bg-accent-subtle p-4">
          <p className="font-semibold">Fundraiser today: {f.name}</p>
          <p className="text-sm">{time(f.start_time).slice(4)} to {time(f.end_time).slice(4)}{f.location ? ` at ${f.location}` : ""}. {f.percent}% of sales in that time go to them. Thank customers who mention it.</p>
        </div>
      ))}
      <Card title="Notes from the last shift">
        <ShiftNotes notes={notes} shops={locations.map((l) => ({ id: l.id, name: l.name }))} timezone={company.timezone} canDeleteAny={false} />
      </Card>

      <Card title="Today’s checklists">
        {lists.every((l) => !l.lists.length) ? <p className="text-sm text-muted">No checklists yet. The owner sets them up.</p> : (
          <ul className="flex flex-col gap-2 text-sm">
            {lists.flatMap(({ shop, lists: ls }) => ls.map((l) => {
              const done = !!l.completed_at;
              return (
                <li key={`${shop.id}:${l.id}`}>
                  <Link href={shop.id ? `/checklists?at=${shop.id}` : "/checklists"} className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-surface">
                    <span>{l.name}{shop.name && shops.length > 1 ? <span className="text-muted"> · {shop.name}</span> : null}</span>
                    <span className={cn("tabular-nums", done ? "text-success" : l.flagged ? "text-danger" : "text-muted")}>{done ? "Done" : `${l.done} of ${l.total}`}{l.flagged && !done ? ` · ${l.flagged} off` : ""}</span>
                  </Link>
                </li>
              );
            }))}
          </ul>
        )}
      </Card>

      <Card title="Catering this week" action={<Link href="/catering" className="text-sm text-accent underline">Catering</Link>}>
        {!orders.length ? <p className="text-sm text-muted">Nothing booked in the next 7 days.</p> : (
          <ul className="flex flex-col gap-2 text-sm">
            {orders.map((o) => (
              <li key={o.id}>
                <Link href={`/catering/${o.id}`} className="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-surface">
                  <CalendarDays aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
                  <span><strong>{o.event_date === today ? "Today" : formatDate(o.event_date)}{time(o.start_time)}:</strong> {o.title}{o.guests ? `, ${o.guests} guests` : ""}{o.location ? ` · ${o.location}` : ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {low.length > 0 && (
        <Card title="Running low" action={<Link href="/stock/shopping" className="text-sm text-accent underline">Shopping list</Link>}>
          <p className="text-sm">{low.map((l) => l.name).join(", ")}</p>
        </Card>
      )}
    </div>
  );
}
