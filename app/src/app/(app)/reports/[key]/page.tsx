import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Missing } from "@/components/app/missing";
import { Hammer } from "lucide-react";
import { appContext } from "@/lib/context";
import { balanceSheet, profitAndLoss, type Report } from "@/lib/services/reports";
import { Amount, Banner, Button, EmptyState, Field, Input, Select, Table, TBody, Td, Tr, buttonStyles, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { PRESETS, isIsoDate, rangeFor, type Preset } from "@/lib/util/periods";
import { REPORTS } from "@/lib/reports-catalog";

export const metadata: Metadata = { title: "Report" };
type Params = Promise<{ key: string }>;
type SP = Promise<{ preset?: string; from?: string; to?: string }>;

function ReportTable({ report, subtitle }: { report: Report; subtitle: string }) {
  const empty = report.rows.every((r) => r.kind !== "account");
  return (
    <div className="rounded-lg border border-border bg-bg">
      <div className="border-b border-border px-4 py-3 text-center">
        <p className="text-base font-semibold">{report.title}</p>
        <p className="text-xs text-muted">{subtitle}</p>
      </div>
      {empty && <p className="px-4 pt-4 text-sm text-muted">No activity in this period.</p>}
      <Table density="compact">
        <caption className="sr-only">{report.title}, {subtitle}</caption>
        <TBody>
          {report.rows.map((r, i) => (
            <Tr key={i} className={cn(r.kind === "total" && "border-t border-border-strong", r.kind === "header" && "bg-surface")}>
              <Td className={cn(r.kind !== "account" && "font-semibold", r.kind === "total" && r.strong && "text-base")} style={{ paddingLeft: `calc(${r.depth} * 1.25rem + 0.75rem)` }}>
                {r.label}
              </Td>
              <Td numeric className={cn(r.kind === "total" && "font-semibold", r.kind === "total" && r.strong && "text-base")}>
                {r.kind === "header" ? "" : <Amount cents={r.cents} />}
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

async function ReportBody({ params, searchParams }: { params: Params; searchParams: SP }) {
  const [{ key }, sp] = await Promise.all([params, searchParams]);
  const meta = REPORTS.flatMap((g) => g.items).find((r) => r.key === key);
  if (!meta) return <Missing what="report" back={{ href: "/reports", label: "All reports" }} body="There’s no report at this address. Pick one from the list." />;
  if (!meta.built) {
    return (
      <>
        <PageHeader title={meta.title} description={meta.about} />
        <PageBody><EmptyState icon={<Hammer />} title="Not built yet" body="This report is planned for milestone M6." action={<Link href="/reports" className={buttonStyles({ variant: "secondary" })}>All reports</Link>} /></PageBody>
      </>
    );
  }
  const { db, company, today } = await appContext();
  const isBS = key === "balance-sheet";
  const preset = (PRESETS.some((p) => p.key === sp.preset) ? sp.preset : isBS ? "this-month" : "this-fy") as Preset;
  const def = rangeFor(preset, today, company.fiscal_year_start_month);
  const from = preset === "custom" && isIsoDate(sp.from) ? sp.from : def.from;
  let to = preset === "custom" && isIsoDate(sp.to) ? sp.to : def.to;
  if (isBS && preset !== "custom" && to > today) to = today;
  const badRange = !isBS && from > to;

  const report = badRange ? null : isBS
    ? await balanceSheet(db, company.id, to, company.fiscal_year_start_month)
    : await profitAndLoss(db, company.id, from, to);

  return (
    <>
      <PageHeader title={meta.title} description={isBS ? `As of ${formatDate(to)}` : `${formatDate(from)} to ${formatDate(to)}`} actions={<Link href="/reports" className={buttonStyles({ variant: "secondary" })}>All reports</Link>} />
      <PageBody className="flex max-w-4xl flex-col gap-5">
        <form className="flex flex-col gap-2" aria-label="Report period">
          <div className="flex flex-wrap items-end gap-3">
          <Field label="Period" className="w-48">
            <Select name="preset" defaultValue={preset}>
              {PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            </Select>
          </Field>
          {!isBS && (
            <Field label="From">
              <Input type="date" name="from" defaultValue={from} className="num" />
            </Field>
          )}
          <Field label={isBS ? "As of" : "To"}>
            <Input type="date" name="to" defaultValue={to} className="num" />
          </Field>
          <Button type="submit" variant="secondary">Run report</Button>
          </div>
          <p className="text-xs text-muted">Choose Custom to use the {isBS ? "date" : "dates"} you type.</p>
        </form>
        {badRange && <Banner tone="warning" title="The start date is after the end date">Swap them and run the report again.</Banner>}
        {report?.checks?.filter((c) => !c.ok).map((c) => (
          <Banner key={c.label} tone="danger" title="These books don't balance">{c.label} failed. Nothing you entered should cause this; it’s a bug in the app. Please report it.</Banner>
        ))}
        {report && <ReportTable report={report} subtitle={`${isBS ? `As of ${formatDate(to)}` : `${formatDate(from)} to ${formatDate(to)}`} · Accrual basis`} />}
        <p className="text-xs text-muted">Accrual basis: income counts when you invoice, expenses when you’re billed. Cash basis and drill-down to transactions come in milestone M6.</p>
      </PageBody>
    </>
  );
}

export default function ReportPage({ params, searchParams }: { params: Params; searchParams: SP }) {
  return (
    <Suspense fallback={<PageBody><TableSkeleton rows={10} /></PageBody>}>
      <ReportBody params={params} searchParams={searchParams} />
    </Suspense>
  );
}
