import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, Info } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { monthClose } from "@/lib/services/month-close";
import { Banner, Card, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { CloseButton } from "./close-button";

export const metadata: Metadata = { title: "Close the month" };
type SP = Promise<{ month?: string }>;

const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const shift = (m: string, n: number) => { const [y, mm] = m.split("-").map(Number); const t = y * 12 + mm - 1 + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; };

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const last = shift(today.slice(0, 7), -1);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month ?? "") && sp.month! <= today.slice(0, 7) ? sp.month! : last;
  const m = await monthClose(db, company.id, month);
  const over = m.end < today;
  const canClose = can(company.role, "manage_company");
  const months = Array.from({ length: 6 }, (_, i) => shift(last, -5 + i));
  const done = m.checks.filter((c) => c.required && c.ok).length, need = m.checks.filter((c) => c.required).length;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <nav aria-label="Month" className="flex flex-wrap gap-1">
        {months.map((x) => (
          <Link key={x} href={`/accounting/close?month=${x}`} aria-current={x === month ? "page" : undefined}
            className={cn("rounded-md px-3 py-1.5 text-sm", x === month ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{monthName(x).replace(/ \d{4}$/, "")}</Link>
        ))}
      </nav>
      {m.closed ? (
        <Banner tone="success" title={`${monthName(month)} is closed`}>The books are locked through {formatDate(m.closedThrough!)}. An admin can open them again in Settings, Advanced.</Banner>
      ) : !over ? (
        <Banner tone="info" title={`${monthName(month)} isn’t over yet`}>You can work through the list now and close it once the month ends.</Banner>
      ) : null}
      <Card title={`${monthName(month)}: ${done} of ${need} done`}>
        <ol className="flex flex-col divide-y divide-border">
          {m.checks.map((c) => (
            <li key={c.key} className="flex gap-3 py-3">
              {c.ok ? <CheckCircle2 aria-hidden className="mt-0.5 size-5 shrink-0 text-success" /> : c.required ? <Circle aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" /> : <Info aria-hidden className="mt-0.5 size-5 shrink-0 text-warning" />}
              <div className="flex flex-1 flex-col gap-0.5">
                <p className="text-sm font-semibold">{c.label}<span className="sr-only">: {c.ok ? "done" : c.required ? "to do" : "worth a look"}</span>{!c.required && <span className="ml-2 text-xs font-normal text-muted">Optional</span>}</p>
                <p className="text-sm text-muted">{c.detail}</p>
              </div>
              {!c.ok && c.href && <Link href={c.href} className="self-center text-sm text-accent underline underline-offset-2">Fix<span className="sr-only">: {c.label}</span></Link>}
            </li>
          ))}
        </ol>
      </Card>
      {!m.closed && over && (canClose
        ? <CloseButton month={month} label={monthName(month)} disabled={!m.ready} />
        : <p className="text-sm text-muted">An admin closes the month once the list is done.</p>)}
      {!m.closed && over && !m.ready && canClose && <p className="text-sm text-muted">Finish the required steps to close {monthName(month)}.</p>}
    </div>
  );
}

export default function ClosePage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Close the month" description="Check the month is complete, then lock it so nothing changes by accident" />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
