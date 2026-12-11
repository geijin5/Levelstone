import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Download, Hammer, SlidersHorizontal } from "lucide-react";
import { can } from "@/lib/auth/permissions";
import { getPlLayout } from "@/lib/services/pl-layout";
import { isStandard } from "@/lib/reports/pl-layout";
import { Missing } from "@/components/app/missing";
import { appContext } from "@/lib/context";
import { listAccounts } from "@/lib/services/lists";
import { fiscalYearStart } from "@/lib/services/reports";
import { Banner, Button, EmptyState, Field, Input, Select, buttonStyles, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { PrintButton } from "@/components/app/print-button";
import { PRESETS } from "@/lib/util/periods";
import { queryOf, reportMeta, resolveOptions, runReport, type ReportQuery } from "@/lib/reports/run";
import { AgingView, CompareView, LedgerView, StatementView, TrialBalanceView } from "./views";
import { listLocations } from "@/lib/services/locations";

export const metadata: Metadata = { title: "Report" };
type Params = Promise<{ key: string }>;
type SP = Promise<ReportQuery>;

const NOTE: Record<string, string> = {
  "profit-and-loss": "Accrual basis counts income when you invoice and expenses when you’re billed. Cash basis counts them when they’re paid, in proportion to what was paid; credits applied to an invoice or bill aren’t moved to cash timing. Account names open their lines in the general ledger (which lists entries as posted).",
  "balance-sheet": "Accrual basis. Account names open this fiscal year’s lines, with the opening balance, in the general ledger.",
  "general-ledger": "Every posted entry, with each account’s balance before the period. Income and expense accounts start again at zero each fiscal year.",
  "trial-balance": "Balance sheet accounts carry their whole history; income and expenses are for this fiscal year, and earlier years show as retained earnings.",
  "ar-aging": "What each customer owed on the date, less payments and credits by then. Age counts from the due date.",
  "ap-aging": "What you owed each vendor on the date, less payments and credits by then. Age counts from the due date.",
  "profit-by-location": "Each transaction counts for its location. Set locations in Settings → Locations; bank and card accounts and Square locations can fill them in for you. The mileage line isn’t tied to a location, so it’s only on the whole-business profit and loss.",
};

/** S40: any built report, its period and options in the URL, with export and print */
async function ReportBody({ params, searchParams }: { params: Params; searchParams: SP }) {
  const [{ key }, sp] = await Promise.all([params, searchParams]);
  const meta = reportMeta(key);
  if (!meta) return <Missing what="report" back={{ href: "/reports", label: "All reports" }} body="There’s no report at this address. Pick one from the list." />;
  if (meta.href) redirect(meta.href);
  if (!meta.built) {
    return (
      <>
        <PageHeader title={meta.title} description={meta.about} />
        <PageBody><EmptyState icon={<Hammer />} title="Not built yet" body="This report isn’t ready yet. The others in the list are." action={<Link href="/reports" className={buttonStyles({ variant: "secondary" })}>All reports</Link>} /></PageBody>
      </>
    );
  }
  const { db, company, today } = await appContext();
  const opts = resolveOptions(key, sp, today, company.fiscal_year_start_month, company.accounting_method === "cash" ? "cash" : "accrual");
  const [ran, accounts, locations] = await Promise.all([
    runReport(db, company, opts),
    key === "general-ledger" ? listAccounts(db, company.id) : Promise.resolve([]),
    key === "profit-and-loss" ? listLocations(db, company.id, { includeInactive: true }) : Promise.resolve([]),
  ]);
  const period = opts.asOf ? `As of ${formatDate(opts.to)}` : `${formatDate(opts.from)} to ${formatDate(opts.to)}`;
  const account = accounts.find((a) => a.id === opts.accountId);
  const title = account ? `Transaction detail: ${account.name}` : ran?.kind === "statement" ? ran.report.title : meta.title;
  const isPl = key === "profit-and-loss";
  const layout = isPl ? await getPlLayout(db, company.id) : null;
  const customized = layout != null && !isStandard(layout);
  const where = opts.location ? ` · ${opts.location === "none" ? "No location" : locations.find((l) => l.id === opts.location)?.name ?? ""}` : "";
  const subtitle = `${company.name} · ${period}${key === "profit-and-loss" || key === "profit-by-location" ? ` · ${opts.basis === "cash" ? "Cash" : "Accrual"} basis` : ""}${where}`;
  const fyStart = fiscalYearStart(opts.to, company.fiscal_year_start_month);

  return (
    <>
      <PageHeader title={title} description={period}
        actions={
          <>
            {ran && <a href={`/reports/${key}/export?${queryOf(opts)}`} className={buttonStyles({ variant: "secondary", className: "print:hidden" })} download><Download aria-hidden className="size-4" />Export CSV</a>}
            {isPl && can(company.role, "write") && <Link href="/reports/profit-and-loss/customize" className={buttonStyles({ variant: "secondary", className: "print:hidden" })}><SlidersHorizontal aria-hidden className="size-4" />Customize</Link>}
            <PrintButton label="Print or PDF" />
            <Link href="/reports" className={buttonStyles({ variant: "secondary", className: "print:hidden" })}>All reports</Link>
          </>
        } />
      <PageBody className="flex max-w-5xl flex-col gap-5">
        <form className="flex flex-col gap-2 print:hidden" aria-label="Report options">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Period" className="w-44">
              <Select name="preset" defaultValue={opts.preset}>
                {PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </Select>
            </Field>
            {!opts.asOf && <Field label="From"><Input type="date" name="from" defaultValue={opts.from} className="num" /></Field>}
            <Field label={opts.asOf ? "As of" : "To"}><Input type="date" name="to" defaultValue={opts.to} className="num" /></Field>
            {(key === "profit-and-loss" || key === "profit-by-location") && (
              <Field label="Basis" className="w-32">
                <Select name="basis" defaultValue={opts.basis}><option value="accrual">Accrual</option><option value="cash">Cash</option></Select>
              </Field>
            )}
            {key === "profit-and-loss" && locations.length > 0 && (
              <Field label="Location" className="w-48">
                <Select name="location" defaultValue={opts.location ?? ""}>
                  <option value="">All locations</option>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}{l.is_active ? "" : " (inactive)"}</option>)}
                  <option value="none">No location</option>
                </Select>
              </Field>
            )}
            {key === "general-ledger" && (
              <Field label="Account" className="w-64">
                <Select name="account" defaultValue={opts.accountId ?? ""}>
                  <option value="">All accounts</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{" ".repeat(a.depth)}{a.number ? `${a.number} ` : ""}{a.name}</option>)}
                </Select>
              </Field>
            )}
            {(key === "ar-aging" || key === "ap-aging") && (
              <Field label="View" className="w-36">
                <Select name="view" defaultValue={opts.detail ? "detail" : "summary"}><option value="summary">Summary</option><option value="detail">Detail</option></Select>
              </Field>
            )}
            <Button type="submit" variant="secondary">Run report</Button>
          </div>
          {opts.standard && <input type="hidden" name="layout" value="standard" />}
          <p className="text-xs text-muted">Choose Custom to use the {opts.asOf ? "date" : "dates"} you type.</p>
          {customized && (
            <p className="text-xs text-muted">
              {opts.standard ? "Showing the standard layout. " : "Showing your layout. "}
              <Link className="text-accent underline underline-offset-2" href={`/reports/${key}?${queryOf({ ...opts, standard: !opts.standard })}`}>{opts.standard ? "Show your layout" : "Show the standard layout"}</Link>
            </p>
          )}
        </form>
        {opts.badRange && <Banner tone="warning" title="The start date is after the end date">Swap them and run the report again.</Banner>}
        {ran?.kind === "statement" && ran.report.checks?.filter((c) => !c.ok).map((c) => (
          <Banner key={c.label} tone="danger" title="These books don't balance">{c.label} failed. Nothing you entered should cause this; it’s a bug in the app. Please report it.</Banner>
        ))}
        {ran?.kind === "tb" && ran.tb.debit_cents !== ran.tb.credit_cents && <Banner tone="danger" title="Debits and credits differ">That shouldn’t happen; it’s a bug in the app. Please report it.</Banner>}
        {ran?.kind === "statement" && <StatementView report={ran.report} subtitle={subtitle} opts={opts} fyStart={fyStart} />}
        {ran?.kind === "gl" && <LedgerView gl={ran.gl} title={title} subtitle={subtitle} />}
        {ran?.kind === "tb" && <TrialBalanceView tb={ran.tb} subtitle={subtitle} opts={opts} fyStart={fyStart} />}
        {ran?.kind === "compare" && <CompareView compare={ran.compare} subtitle={subtitle} />}
        {ran?.kind === "aging" && <AgingView aging={ran.aging} title={meta.title} subtitle={subtitle} detail={opts.detail} />}
        <p className="text-xs text-muted">{NOTE[key]}</p>
        {key === "profit-and-loss" && locations.length > 0 && !opts.location && <p className="text-xs text-muted">See every location side by side in <Link className="text-accent underline underline-offset-2" href={`/reports/profit-by-location?${queryOf({ from: opts.from, to: opts.to, basis: opts.basis })}`}>profit and loss by location</Link>.</p>}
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
