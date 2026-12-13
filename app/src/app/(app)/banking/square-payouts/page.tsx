import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Banknote } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { squarePayouts, type PayoutRow, type PayoutState } from "@/lib/services/square-payouts";
import { Amount, Banner, Card, EmptyState, StatusPill, Table, TBody, Td, Th, THead, Tr, buttonStyles, formatDate, type Status } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { txnHref } from "@/lib/util/txn-labels";
import { MatchDeposit, RecordPayout } from "./controls";

export const metadata: Metadata = { title: "Square payouts" };

const STATE: Record<PayoutState, { status: Status; label: string }> = {
  matched: { status: "reconciled", label: "Matched" },
  recorded: { status: "cleared", label: "Transfer recorded" },
  deposit_found: { status: "pending", label: "Deposit found" },
  counted_as_income: { status: "overdue", label: "Counted twice" },
  no_deposit: { status: "partial", label: "No deposit yet" },
};
const link = "text-accent underline-offset-2 hover:underline";

function Contents({ p }: { p: PayoutRow }) {
  if (!p.read) return <span className="text-muted">Square hasn’t said yet</span>;
  const parts = [
    p.sales.count ? `${p.sales.count} sale${p.sales.count === 1 ? "" : "s"}` : null,
    p.refunds.count ? `${p.refunds.count} refund${p.refunds.count === 1 ? "" : "s"}` : null,
  ].filter(Boolean).join(", ");
  return (
    <span className="flex flex-col text-xs">
      <span>{parts || "No sales in the feed"}</span>
      <span className="text-muted">
        <Amount cents={p.sales.cents} /> sales{p.fees ? <>, <Amount cents={p.fees} /> fees</> : null}{p.refunds.cents ? <>, <Amount cents={p.refunds.cents} /> refunds</> : null}
        {p.loan ? <>, <Amount cents={-p.loan} /> loan repayment</> : null}
        {p.other ? <>, <Amount cents={p.other} /> other</> : null}
      </span>
    </span>
  );
}

function Deposit({ p }: { p: PayoutRow }) {
  if (!p.deposit) return <span className="text-muted">{p.state === "recorded" ? "Not in a statement yet" : "None of that amount yet"}</span>;
  const d = p.deposit;
  return (
    <span className="flex min-w-0 flex-col text-xs">
      <span className="truncate font-semibold" title={d.account}>{d.account}</span>
      <span className="truncate text-muted" title={d.description}>{formatDate(d.date)} · {d.description}</span>
      {p.state === "counted_as_income" && d.transactionId && d.txnType && (
        <Link href={txnHref(d.txnType, d.transactionId)} className={link}>See how it was added</Link>
      )}
    </span>
  );
}

async function Body() {
  const { db, company } = await appContext();
  const canWrite = can(company.role, "write");
  const [all, banks] = await Promise.all([
    squarePayouts(db, company.id),
    db.query<{ id: string; name: string }>(`select id, name from accounts where company_id = $1 and account_type = 'bank' and is_active order by lower(name)`, [company.id]),
  ]);
  if (all.length === 0) {
    return <EmptyState icon={<Banknote />} title="Square isn’t connected" body="Connect Square to bring in its sales, fees and payouts. Each payout then shows here beside the deposit it made at your bank."
      action={canWrite ? <Link href="/banking/connections" className={buttonStyles()}>Connect Square</Link> : undefined} />;
  }
  return (
    <div className="flex flex-col gap-10">
      {all.map((s) => {
        const choices = banks.rows.filter((b) => b.id !== s.accountId);
        const twice = s.payouts.filter((p) => p.state === "counted_as_income");
        return (
          <section key={s.connectionId} aria-labelledby={`h-${s.connectionId}`} className="flex flex-col gap-4">
            {all.length > 1 && <h2 id={`h-${s.connectionId}`} className="text-base font-semibold">{s.name}</h2>}
            {all.length === 1 && <h2 id={`h-${s.connectionId}`} className="sr-only">{s.name}</h2>}
            <div className="grid gap-3 sm:grid-cols-3">
              <Card>
                <p className="text-xs text-muted">{s.accountName} account in your books</p>
                <p className="text-xl font-semibold"><Amount cents={s.balance} /></p>
                <p className="mt-1 text-xs text-muted">Money Square is holding, once every line is reviewed.</p>
              </Card>
              <Card>
                <p className="text-xs text-muted">Waiting for the next payout</p>
                <p className="text-xl font-semibold"><Amount cents={s.waiting.cents} /></p>
                <p className="mt-1 text-xs text-muted">{s.waiting.count} line{s.waiting.count === 1 ? "" : "s"}{s.waiting.since ? ` from around ${formatDate(s.waiting.since)} on` : ""}. Normal: Square pays out a day or two later.</p>
              </Card>
              <Card>
                <p className="text-xs text-muted">In no payout</p>
                <p className={`text-xl font-semibold ${s.unexplained.cents ? "text-warning" : ""}`}><Amount cents={s.unexplained.cents} /></p>
                <p className="mt-1 text-xs text-muted">{s.unexplained.count ? `${s.unexplained.count} older line${s.unexplained.count === 1 ? "" : "s"} no payout paid out. See below.` : "Every older sale, fee and refund is in a payout."}</p>
              </Card>
            </div>

            {twice.length > 0 && (
              <Banner tone="danger" title={`${twice.length} deposit${twice.length === 1 ? " was" : "s were"} added as income`}>
                Square payouts are your own sales moving to the bank; the sales are already in the books from the Square feed. Undo {twice.length === 1 ? "that deposit" : "those deposits"} in Banking, then record each payout as a transfer here.
              </Banner>
            )}
            {s.unread > 0 && <p className="text-sm text-muted">Square hasn’t listed what’s in {s.unread} payout{s.unread === 1 ? "" : "s"} yet. They’re read a few at a time on each refresh.</p>}

            {s.payouts.length === 0 ? (
              <p className="text-sm text-muted">No payouts yet. They show here after Square sends money to your bank.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table>
                  <caption className="sr-only">Square payouts and their deposits</caption>
                  <THead>
                    <tr><Th>Payout</Th><Th numeric>Amount</Th><Th className="hidden md:table-cell">What it paid out</Th><Th>Bank deposit</Th><Th>Status</Th><Th><span className="sr-only">Actions</span></Th></tr>
                  </THead>
                  <TBody>
                    {s.payouts.map((p) => {
                      const label = `the ${formatDate(p.date)} payout`;
                      return (
                        <Tr key={p.lineId}>
                          <Td className="whitespace-nowrap">
                            <span className="num block">{formatDate(p.date)}</span>
                            {p.location && <span className="block max-w-40 truncate text-xs text-muted" title={p.location}>{p.location}</span>}
                          </Td>
                          <Td numeric><Amount cents={p.cents} /></Td>
                          <Td className="hidden md:table-cell"><Contents p={p} /></Td>
                          <Td className="max-w-64"><Deposit p={p} /></Td>
                          <Td><StatusPill status={STATE[p.state].status} label={STATE[p.state].label} /></Td>
                          <Td className="text-right">
                            {canWrite && (p.state === "deposit_found" || p.state === "no_deposit") && (
                              <RecordPayout lineId={p.lineId} depositAccountId={p.state === "deposit_found" ? p.deposit!.accountId : null} banks={choices} label={label} />
                            )}
                            {canWrite && p.state === "recorded" && p.deposit && p.transferId && <MatchDeposit depositLineId={p.deposit.lineId} transferId={p.transferId} label={label} />}
                            {p.transferId && p.state === "matched" && <Link href={txnHref("transfer", p.transferId)} className={`text-sm ${link}`}>Transfer</Link>}
                          </Td>
                        </Tr>
                      );
                    })}
                  </TBody>
                </Table>
              </div>
            )}
          </section>
        );
      })}
      <p className="text-xs text-muted">
        A payout matches a deposit of the same amount within 3 days, in any bank account but Square’s. Lines in no payout are usually sales from before the feed’s start date, or a payout Square hasn’t listed yet. Review them in <Link href="/banking" className={link}>Banking</Link>.
      </p>
    </div>
  );
}

export default function SquarePayoutsPage() {
  return (
    <>
      <PageHeader title="Square payouts" description="What each payout paid out, and the deposit it made at your bank" />
      <PageBody className="flex max-w-6xl flex-col gap-6">
        <Suspense fallback={<TableSkeleton rows={8} />}><Body /></Suspense>
      </PageBody>
    </>
  );
}
