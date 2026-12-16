import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { loanSuggestions, loansView, type Loan } from "@/lib/services/loans";
import { Amount, Banner, Card, StatusPill, Table, TBody, Td, Th, THead, Tr, formatDate, formatMoney } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { txnHref } from "@/lib/util/txn-labels";
import { AddLoan, FileDeposit, LoanTools, RecordRepayments } from "./controls";

export const metadata: Metadata = { title: "Square loans" };
const link = "text-accent underline underline-offset-2";

function Deposit({ l, canWrite }: { l: Loan; canWrite: boolean }) {
  const d = l.deposit;
  if (d.state === "recorded") return <p className="text-sm text-muted">The money arriving is <Link className={link} href={txnHref(d.txnType, d.transactionId)}>in your books as borrowed</Link>, not income.</p>;
  if (d.state === "missing") return <Banner tone="info" title="The deposit isn’t in your books yet">When the bank line for {formatMoney(l.principal)} comes in, file it here as borrowed money. Don’t add it as income.</Banner>;
  return (
    <Banner tone="warning" title={d.line.filedTo ? `The deposit is filed as ${d.line.filedTo}` : "The deposit is waiting in For review"}>
      <span className="mb-3 block">{formatDate(d.line.date)}, {d.line.account}: {d.line.description}. A loan is money you owe, not income.</span>
      {canWrite && <FileDeposit loanId={l.id} />}
    </Banner>
  );
}

function LoanCard({ l, canWrite, today }: { l: Loan; canWrite: boolean; today: string }) {
  const total = l.principal + l.fee, paid = l.principalPaid + l.feePaid, pct = Math.max(0, Math.min(100, Math.round((paid / total) * 100)));
  const name = `loan from ${formatDate(l.startDate)}`;
  return (
    <Card title={`Loan from ${formatDate(l.startDate)}`}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><p className="text-xs text-muted">Still owed, fee included</p><Amount cents={l.owed} className="text-xl font-semibold" /></div>
          {l.owed === 0 ? <StatusPill status="paid" label="Paid off" /> : <p className="text-sm text-muted">{pct}% repaid</p>}
        </div>
        <div role="progressbar" aria-label={`Repaid on the ${name}`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-surface-sunken"><div className="h-full bg-accent" style={{ width: `${pct}%` }} /></div>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-muted">Borrowed</dt><dd><Amount cents={l.principal} /></dd></div>
          <div><dt className="text-muted">Square’s fee</dt><dd><Amount cents={l.fee} /></dd></div>
          <div><dt className="text-muted">Loan repaid</dt><dd><Amount cents={l.principalPaid} /></dd></div>
          <div><dt className="text-muted">Fee paid so far</dt><dd><Amount cents={l.feePaid} /></dd></div>
        </dl>
        <Deposit l={l} canWrite={canWrite} />
        {l.repayments.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm text-accent">{l.repayments.length} {l.repayments.length === 1 ? "repayment" : "repayments"} recorded</summary>
            <div className="mt-2 overflow-x-auto rounded-lg border border-border">
              <Table>
                <caption className="sr-only">Repayments on the {name}</caption>
                <THead><tr><Th>Date</Th><Th numeric>Loan</Th><Th numeric>Fee</Th><Th numeric className="hidden sm:table-cell">Total</Th></tr></THead>
                <TBody>{[...l.repayments].reverse().map((r) => (
                  <Tr key={r.transactionId}>
                    <Td className="whitespace-nowrap"><Link className={link} href={txnHref(r.txnType, r.transactionId)}>{formatDate(r.date)}</Link></Td>
                    <Td numeric><Amount cents={r.principal} /></Td><Td numeric><Amount cents={r.fee} /></Td><Td numeric className="hidden sm:table-cell"><Amount cents={r.principal + r.fee} /></Td>
                  </Tr>
                ))}</TBody>
              </Table>
            </div>
          </details>
        )}
        {canWrite && <LoanTools loanId={l.id} owed={l.owed} today={today} name={name} />}
      </div>
    </Card>
  );
}

async function Body() {
  const { db, company, today } = await appContext();
  const canWrite = can(company.role, "write");
  const [v, suggestions, accounts] = await Promise.all([
    loansView(db, company.id),
    loanSuggestions(db, company.id),
    db.query<{ id: string; name: string; square: boolean }>(
      `select a.id, a.name, exists (select 1 from bank_accounts b join bank_connections c on c.id = b.connection_id where b.account_id = a.id and c.provider = 'square') as square
         from accounts a where a.company_id = $1 and a.account_type = 'bank' and a.is_active order by square desc, lower(a.name)`, [company.id]),
  ]);
  const { loans, plan } = v;
  const toRecord = plan.entries.reduce((s, e) => s + e.principal + e.fee, 0), fee = plan.entries.reduce((s, e) => s + e.fee, 0);
  const connected = accounts.rows.some((a) => a.square);
  // Square keeps repayments out of card sales before paying out, so with the feed connected only its account is offered
  const repaidFrom = connected ? accounts.rows.filter((a) => a.square) : accounts.rows;
  return (
    <div className="flex flex-col gap-6">
      {plan.entries.length > 0 && (
        <Card title="Repayments to record">
          <div className="flex flex-col gap-3 text-sm">
            <p>Square kept <strong>{formatMoney(toRecord)}</strong> from your payouts: {formatMoney(toRecord - fee)} of the loan and {formatMoney(fee)} of the fee.</p>
            {canWrite && <RecordRepayments count={plan.entries.length} cents={toRecord} />}
          </div>
        </Card>
      )}
      {plan.unplaced.cents !== 0 && (
        <Banner tone="info" title={`Square kept ${formatMoney(plan.unplaced.cents)} for a loan that isn’t here`}>
          That’s in payouts from {formatDate(plan.unplaced.from!)} to {formatDate(plan.unplaced.to!)}. {loans.length ? "It may be an earlier loan, or a fee entered too low. Add the earlier loan if its repayments aren’t in your books; if they are, you can leave this." : "Add the loan below and its repayments are worked out for you."}
        </Banner>
      )}
      {v.mismatch && (
        <Banner tone="warning" title="The Square Loan account doesn’t match these loans">
          The account says you owe {formatMoney(v.mismatch.books)} of what you borrowed; the loans here say {formatMoney(v.mismatch.loans)}. Something else is in <Link className={link} href={`/accounting/accounts/${v.mismatch.accountId}/register`}>the account</Link>, or a loan is missing here.
        </Banner>
      )}
      {v.unread > 0 && <p className="text-sm text-muted">Square’s details for {v.unread} {v.unread === 1 ? "payout haven’t" : "payouts haven’t"} been read yet, so more repayments may turn up. They’re read a few at a time on each refresh.</p>}
      {!connected && loans.length > 0 && <p className="text-sm text-muted">Square isn’t connected, so repayments can’t be read from it. Use <strong>Match Square’s balance</strong> every month instead, or <Link className={link} href="/banking/connections">connect Square</Link>.</p>}
      {[...loans].reverse().map((l) => <LoanCard key={l.id} l={l} canWrite={canWrite} today={today} />)}
      {loans.length === 0 && !canWrite && <p className="text-sm text-muted">No loans are tracked here yet.</p>}
      {canWrite && (loans.length === 0 ? (
        <Card title="Add your Square loan">
          <p className="mb-4 max-w-2xl text-sm text-muted">Square takes its repayments out of your sales before paying you, so they’re on no bank statement. Add the loan and Levelstone keeps track of what you owe, what you’ve repaid and what the fee cost.</p>
          <AddLoan first suggestions={suggestions} accounts={repaidFrom} defaultAccountId={repaidFrom[0]?.id ?? ""} today={today} />
        </Card>
      ) : <AddLoan key={loans.length} first={false} suggestions={suggestions} accounts={repaidFrom} defaultAccountId={repaidFrom[0]?.id ?? ""} today={today} />)}
    </div>
  );
}

export default function SquareLoansPage() {
  return (
    <>
      <PageHeader title="Square loans" description="What you borrowed, what Square has taken back, and what’s left" />
      <PageBody className="flex max-w-4xl flex-col gap-6">
        <Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense>
      </PageBody>
    </>
  );
}
