import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { ownerPay } from "@/lib/services/owner-pay";
import { Banner, Card, cn, formatDate, formatMoney } from "@/components/ui";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { PaySettings } from "./pay-settings";

export const metadata: Metadata = { title: "Owner pay planner" };

async function Body() {
  const { db, company, today } = await appContext();
  if (company.role === "staff") return <NoAccess what="see the owner pay planner" />;
  const p = await ownerPay(db, company.id, today);
  const month = new Date(`${today}T12:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  const rows: { label: string; cents: number; note?: ReactNode }[] = [
    { label: "In the bank today", cents: p.cash_cents },
    { label: "Bills and payments due in the next 30 days", cents: -p.out.cents, note: <Link href="/reports/cash-flow-forecast" className="text-accent underline">See them</Link> },
    { label: "Sales tax collected, not paid yet", cents: -p.sales_tax_cents, note: <Link href="/taxes" className="text-accent underline">Sales tax</Link> },
    { label: "Short in the slow months ahead", cents: -p.off_season_cents, note: p.has_costs ? <Link href="/reports/off-season" className="text-accent underline">Off-season planner</Link> : <Link href="/reports/break-even" className="text-accent underline">Add your fixed costs</Link> },
    { label: "Always leave in the bank", cents: -p.cushion_cents },
    ...(p.count_owed ? [{ label: "Customers owe, due in the next 30 days", cents: p.owed_in_cents }] : []),
  ];
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Card title="You can safely pay yourself">
        <p className={cn("text-3xl font-semibold tabular-nums", p.safe_cents <= 0 && "text-danger")}>{p.safe_cents > 0 ? formatMoney(p.safe_cents) : "Nothing right now"}</p>
        <p className="mt-1 text-sm text-muted">
          {p.safe_cents > 0 ? "and still cover everything below." : `You’d need ${formatMoney(-p.safe_cents)} more to cover everything below.`}
          {" "}Paid to you so far in {month}: {formatMoney(p.paid_this_month_cents)}.
        </p>
      </Card>
      {!p.has_costs && <Banner tone="info" title="Add your fixed costs for a better answer">Without them the planner can’t tell what the slow months will need. <Link href="/reports/break-even" className="text-accent underline">Add them on Break-even</Link>.</Banner>}
      <Card title="How it’s worked out">
        <table className="w-full text-sm">
          <caption className="sr-only">What’s in the bank, less what has to stay there</caption>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-border">
                <th scope="row" className="py-2 pr-3 text-left font-normal">{r.label}{r.note && <span className="ml-2 text-xs">{r.note}</span>}</th>
                <td className="py-2 text-right tabular-nums">{r.cents < 0 ? `− ${formatMoney(-r.cents)}` : formatMoney(r.cents)}</td>
              </tr>
            ))}
            <tr><th scope="row" className="py-2 pr-3 text-left font-semibold">Safe to pay yourself</th><td className={cn("py-2 text-right font-semibold tabular-nums", p.safe_cents < 0 && "text-danger")}>{p.safe_cents < 0 ? `− ${formatMoney(-p.safe_cents)}` : formatMoney(p.safe_cents)}</td></tr>
          </tbody>
        </table>
        {p.out.items.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-accent">The {p.out.items.length} {p.out.items.length === 1 ? "payment" : "payments"} due</summary>
            <ul className="mt-2 flex flex-col gap-1" aria-label="Payments due in the next 30 days">
              {p.out.items.map((i, n) => <li key={n} className="flex justify-between gap-3"><span>{formatDate(i.date)}: {i.label}{i.who ? `, ${i.who}` : ""}</span><span className="tabular-nums">{formatMoney(i.cents)}</span></li>)}
            </ul>
          </details>
        )}
      </Card>
      <Card title="Settings"><PaySettings cushion={p.cushion_cents} suggested={p.cushion_suggested_cents} set={p.cushion_set} countOwed={p.count_owed} /></Card>
      <p className="text-sm text-muted">When you pay yourself, record it as <strong>Owner draws</strong>, never as an expense: a transfer or check from the business bank to you, filed to Owner draws. That’s what “paid to you so far” counts.</p>
    </div>
  );
}

export default function OwnerPayPage() {
  return (
    <>
      <PageHeader title="Owner pay planner" description="How much you can pay yourself now and still cover the bills, sales tax, the slow months and a cushion." />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense></PageBody>
    </>
  );
}
