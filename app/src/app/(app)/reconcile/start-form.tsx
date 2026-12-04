"use client";
import * as React from "react";
import Link from "next/link";
import { Amount, Banner, Button, DatePicker, Field, MoneyInput, Select, buttonStyles, formatDate } from "@/components/ui";
import type { ReconcileAccount } from "@/lib/services/reconcile";
import { startAction } from "./actions";

/** the last day of the month before `today`: most people reconcile last month's statement */
function lastMonthEnd(today: string) {
  const [y, m] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
}

export function StartForm({ accounts, accountId, today }: { accounts: ReconcileAccount[]; accountId: string; today: string }) {
  const [account, setAccount] = React.useState(accountId);
  const [endDate, setEndDate] = React.useState<string | null>(lastMonthEnd(today));
  const [ending, setEnding] = React.useState<number | null>(null);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const a = accounts.find((x) => x.account_id === account)!;
  const card = a.account_type === "credit_card";
  const fe = (f: string) => (error?.field === f ? error.message : undefined);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!endDate) return setError({ message: "Enter the statement's ending date", field: "statementEndDate" });
    if (ending == null) return setError({ message: "Enter the ending balance from your statement", field: "endingBalanceCents" });
    setBusy(true);
    const r = await startAction({ accountId: account, statementEndDate: endDate, endingBalanceCents: ending });
    setBusy(false);
    if (r && !r.ok) setError({ message: r.message, field: r.field });
  };

  return (
    <form onSubmit={submit} noValidate aria-labelledby="start-h" className="flex flex-col gap-4 rounded-lg border border-border p-5">
      <h2 id="start-h" className="text-base font-semibold">Start reconciling</h2>
      <Field label="Account" className="max-w-sm">
        <Select value={account} onChange={(e) => { setAccount(e.target.value); setError(null); }}>
          {accounts.map((x) => <option key={x.account_id} value={x.account_id}>{x.name}{x.account_type === "credit_card" ? " (card)" : ""}</option>)}
        </Select>
      </Field>
      {a.in_progress ? (
        <Banner tone="info" title="A reconciliation is already in progress">
          <p>Statement ending {formatDate(a.in_progress.statement_end_date)}, balance <Amount cents={a.in_progress.ending_balance_cents} />.</p>
          <Link href={`/reconcile/${a.in_progress.id}`} className={buttonStyles({ className: "mt-3" })}>Resume</Link>
        </Banner>
      ) : (
        <>
          <dl className="flex gap-3 text-sm">
            <dt className="text-muted">Beginning balance</dt>
            <dd><Amount cents={a.beginning_cents} /> <span className="text-xs text-muted">{a.last_end_date ? `(reconciled through ${formatDate(a.last_end_date)})` : "(never reconciled)"}</span></dd>
          </dl>
          <p className="-mt-2 text-xs text-muted">This should match the starting balance printed on your statement. If it doesn’t, a reconciled transaction was changed, or this statement isn’t the next one.</p>
          <div className="grid gap-4 sm:grid-cols-2 sm:max-w-xl">
            <Field label="Statement ending date" error={fe("statementEndDate")}><DatePicker value={endDate} onChange={setEndDate} /></Field>
            <Field label={card ? "Ending balance owed" : "Ending balance"} error={fe("endingBalanceCents")} help={card ? "The new balance on the card statement" : "The closing balance on the statement"}>
              <MoneyInput value={ending} onValueChange={setEnding} allowNegative />
            </Field>
          </div>
          {error && !["statementEndDate", "endingBalanceCents"].includes(error.field ?? "") && <Banner tone="danger" title="Can’t start">{error.message}</Banner>}
          <div><Button type="submit" loading={busy}>Start reconciling</Button></div>
        </>
      )}
    </form>
  );
}
