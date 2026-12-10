import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listTrips, mileageSummary, milesByMonth, milesText, ratesText, usualTrips } from "@/lib/services/mileage";
import { fiscalYearOf } from "@/lib/services/year-end";
import { Download } from "lucide-react";
import { Amount, Card, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ExpensesTabs } from "../tabs";
import { MileageRate, NewTrip, TripList } from "./mileage-form";

export const metadata: Metadata = { title: "Mileage" };
type SP = Promise<{ year?: string }>;

/** the mileage log: business and personal trips by fiscal year, and what the business miles are worth */
async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const current = fiscalYearOf(today, company.fiscal_year_start_month);
  const last = fiscalYearOf(new Date(Date.parse(`${current.start}T00:00:00Z`) - 86400000).toISOString().slice(0, 10), company.fiscal_year_start_month);
  const fy = sp.year === "last" ? last : current;
  const [trips, sum, usual] = await Promise.all([listTrips(db, company.id, fy.start, fy.end), mileageSummary(db, company.id, fy.start, fy.end), usualTrips(db, company.id)]);
  const months = milesByMonth(trips, sum.schedule);
  const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const personal = trips.filter((t) => t.purpose === "personal").reduce((s, t) => s + t.distance_miles, 0);
  const tab = (key: "current" | "last", label: string) => (
    <Link href={key === "last" ? "/expenses/mileage?year=last" : "/expenses/mileage"} aria-current={(sp.year === "last") === (key === "last") ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm", (sp.year === "last") === (key === "last") ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{label}</Link>
  );
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <div className="grid gap-4 md:grid-cols-[1fr_1fr]">
        <Card title="Business miles">
          <div className="flex flex-col gap-1 text-sm">
            <p className="text-2xl font-semibold num">{milesText(sum.miles)}</p>
            <p className="text-muted">{formatDate(fy.start)} to {formatDate(fy.end)}, {sum.trips} trip{sum.trips === 1 ? "" : "s"}. At {ratesText(sum)}: <Amount cents={sum.cents} />.</p>
            {personal > 0 && <p className="text-xs text-muted">Plus {milesText(personal)} personal, which don’t count.</p>}
            <p className="text-xs text-muted">To show this on your profit and loss, turn on the mileage line in <Link className="text-accent underline underline-offset-2" href="/reports/profit-and-loss/customize">Customize profit and loss</Link>.</p>
          </div>
        </Card>
        <MileageRate rates={sum.schedule} today={today} canManage={can(company.role, "manage_company")} />
      </div>
      {can(company.role, "write") && <NewTrip today={today} usual={usual} />}
      {months.length > 0 && (
        <section aria-labelledby="by-month" className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="by-month" className="text-sm font-semibold">By month</h2>
            <a href={`/expenses/mileage/export?from=${fy.start}&to=${fy.end}`} className={buttonStyles({ variant: "secondary", size: "sm" })} download><Download aria-hidden className="size-4" />Download the log (CSV)</a>
          </div>
          <div className="overflow-x-auto rounded-lg border border-border bg-bg">
            <Table>
              <caption className="sr-only">Miles by month</caption>
              <THead><tr><Th>Month</Th><Th numeric>Trips</Th><Th numeric>Business miles</Th><Th numeric className="hidden sm:table-cell">Personal miles</Th><Th numeric>Value</Th><Th><span className="sr-only">Download</span></Th></tr></THead>
              <TBody>
                {months.map((m) => {
                  const end = new Date(Date.UTC(Number(m.month.slice(0, 4)), Number(m.month.slice(5, 7)), 0)).toISOString().slice(0, 10);
                  return (
                    <Tr key={m.month}>
                      <Td>{monthName(m.month)}</Td>
                      <Td numeric>{m.trips}</Td>
                      <Td numeric>{m.business.toLocaleString("en-US", { maximumFractionDigits: 2 })}</Td>
                      <Td numeric className="hidden sm:table-cell">{m.personal.toLocaleString("en-US", { maximumFractionDigits: 2 })}</Td>
                      <Td numeric><Amount cents={m.cents} /></Td>
                      <Td className="text-right"><a href={`/expenses/mileage/export?from=${m.month}-01&to=${end}`} className="text-sm text-accent underline underline-offset-2" download>CSV<span className="sr-only"> for {monthName(m.month)}</span></a></Td>
                    </Tr>
                  );
                })}
              </TBody>
              <TFoot><tr><Td className="font-semibold">Total</Td><Td numeric>{trips.length}</Td><Td numeric className="font-semibold">{sum.miles.toLocaleString("en-US", { maximumFractionDigits: 2 })}</Td><Td className="hidden sm:table-cell" /><Td numeric className="font-semibold"><Amount cents={sum.cents} /></Td><Td /></tr></TFoot>
            </Table>
          </div>
        </section>
      )}
      <section aria-labelledby="trips" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="trips" className="text-sm font-semibold">Trips</h2>
          <nav aria-label="Fiscal year" className="flex gap-1">{tab("current", "This fiscal year")}{tab("last", "Last fiscal year")}</nav>
        </div>
        <TripList trips={trips} canWrite={can(company.role, "write")} />
      </section>
    </div>
  );
}

export default function MileagePage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Mileage" description="Trips you drive for the business, and what they’re worth at your rate" />
      <PageBody className="flex flex-col gap-5">
        <ExpensesTabs current="mileage" />
        <Suspense fallback={<TableSkeleton rows={6} />}><Body searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
