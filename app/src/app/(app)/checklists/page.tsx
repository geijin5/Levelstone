import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { CheckCircle2, ClipboardList, History, Settings2, Thermometer } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listLocations } from "@/lib/services/locations";
import { checklistsToday, seasonLists } from "@/lib/services/checklists";
import { EmptyState, buttonStyles, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { OpenButton, SeasonStarterButton, StarterButton } from "./open-button";

export const metadata: Metadata = { title: "Checklists" };
type SP = Promise<{ at?: string }>;

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const locations = await listLocations(db, company.id);
  const at = locations.find((l) => l.id === sp.at)?.id ?? locations[0]?.id ?? null;
  const [lists, season] = await Promise.all([checklistsToday(db, company.id, { locationId: at, date: today }), seasonLists(db, company.id, at)]);
  const canWrite = can(company.role, "write");
  const canShop = can(company.role, "shop");
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: company.timezone || "UTC", hour: "numeric", minute: "2-digit" });

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {locations.length > 1 ? (
          <nav aria-label="Shop" className="flex flex-wrap gap-1">
            {locations.map((l) => (
              <Link key={l.id} href={`/checklists?at=${l.id}`} aria-current={l.id === at ? "page" : undefined}
                className={cn("rounded-md px-3 py-1.5 text-sm", l.id === at ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{l.name}</Link>
            ))}
          </nav>
        ) : <span className="text-sm text-muted">{formatDate(today)}</span>}
        <div className="flex flex-wrap gap-2">
          <Link href="/checklists/history" className={buttonStyles({ variant: "ghost", size: "sm" })}><History aria-hidden className="size-4" />Past days</Link>
          <Link href="/checklists/readings" className={buttonStyles({ variant: "ghost", size: "sm" })}><Thermometer aria-hidden className="size-4" />Temperatures</Link>
          {canWrite && <Link href="/checklists/setup" className={buttonStyles({ variant: "ghost", size: "sm" })}><Settings2 aria-hidden className="size-4" />Edit lists</Link>}
        </div>
      </div>
      {!lists.length ? (
        <EmptyState icon={<ClipboardList aria-hidden />} title="No checklists yet"
          body="Opening and closing lists for each shift, with who did each job and when. Start from ours and change them to suit."
          action={canWrite ? <StarterButton /> : undefined} />
      ) : (
        <ul className="flex flex-col gap-3">
          {lists.map((l) => {
            const done = !!l.completed_at;
            return (
              <li key={l.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-4">
                {done ? <CheckCircle2 aria-hidden className="size-6 text-success" /> : <ClipboardList aria-hidden className="size-6 text-muted" />}
                <div className="flex min-w-40 flex-1 flex-col">
                  <span className="font-semibold">{l.name}</span>
                  <span className="text-sm text-muted">
                    {done ? `Done by ${l.completed_by ?? "someone"} at ${time(l.completed_at!)}` : l.run_id ? `${l.done} of ${l.total} done` : `${l.total} ${l.total === 1 ? "job" : "jobs"}`}
                    {l.flagged > 0 && <span className="font-semibold text-danger"> · {l.flagged} {l.flagged === 1 ? "reading" : "readings"} off</span>}
                  </span>
                </div>
                {l.run_id
                  ? <Link href={`/checklists/runs/${l.run_id}`} className={buttonStyles({ variant: done ? "ghost" : "primary", size: "sm" })}>{done ? "See it" : "Carry on"}</Link>
                  : canShop && l.total > 0 ? <OpenButton checklistId={l.id} locationId={at} /> : null}
              </li>
            );
          })}
        </ul>
      )}
      <section aria-labelledby="h-season" className="mt-4 flex flex-col gap-3">
        <h2 id="h-season" className="text-base font-semibold">Once a season</h2>
        {!season.length ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
            <span>Closing up for winter and reopening in spring: lists that carry on over several days until they’re done.</span>
            {canWrite && <SeasonStarterButton />}
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {season.map((l) => {
              const open = l.run_id && !l.completed_at;
              return (
                <li key={l.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-4">
                  <ClipboardList aria-hidden className="size-6 text-muted" />
                  <div className="flex min-w-40 flex-1 flex-col">
                    <span className="font-semibold">{l.name}</span>
                    <span className="text-sm text-muted">
                      {open ? `${l.done} of ${l.total} done, started ${formatDate(l.run_date!)}` : l.completed_at ? `Last done ${formatDate(l.completed_at.slice(0, 10))} by ${l.completed_by ?? "someone"}` : `${l.total} jobs`}
                    </span>
                  </div>
                  {open
                    ? <Link href={`/checklists/runs/${l.run_id}`} className={buttonStyles({ variant: "primary", size: "sm" })}>Carry on</Link>
                    : canShop && l.total > 0 ? <OpenButton checklistId={l.id} locationId={at} /> : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function ChecklistsPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Checklists" description="Today’s opening and closing jobs. Each tick records who did it and when." />
      <PageBody><Suspense fallback={<TableSkeleton rows={3} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
