"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Field, Input, MoneyInput, Select, formatDate, formatMoney, useToast } from "@/components/ui";
import type { ActionResult } from "@/lib/actions/result";
import { createLoanAction, deleteLoanAction, recordDepositAction, recordRepaymentsAction, setOwedAction } from "./actions";

/** run a change, ask for the closing password if it lands in a closed month, and say how it went */
function useChange() {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [needPw, setNeedPw] = React.useState(false);
  const [pw, setPw] = React.useState("");
  const [pending, start] = React.useTransition();
  function run<T>(act: (closingPassword: string | null) => Promise<ActionResult<T>>, title: string | ((data: T | undefined) => string), after?: () => void) {
    setError(null);
    start(async () => {
      const r = await act(needPw ? pw : null);
      if (!r.ok) {
        if (r.field === "closingPassword") setNeedPw(true);
        return setError(r);
      }
      toast({ tone: "success", title: typeof title === "string" ? title : title(r.data) });
      after?.();
      router.refresh();
    });
  }
  const password = needPw ? (
    <Field label="Closing password" help="This is in a month you’ve closed" error={error?.field === "closingPassword" ? error.message : undefined} className="max-w-xs">
      <Input type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} />
    </Field>
  ) : null;
  return { run, pending, error, setError, password, err: (f: string) => (error?.field === f ? error.message : undefined) };
}

const Problem = ({ error, fields = [] }: { error: { message: string; field?: string } | null; fields?: string[] }) =>
  error && !["closingPassword", ...fields].includes(error.field ?? "") ? <Banner tone="danger" title="Not saved">{error.message}</Banner> : null;

export type Suggestion = { lineId: string; date: string; cents: number; account: string };

export function AddLoan({ suggestions, accounts, defaultAccountId, today, first }: { suggestions: Suggestion[]; accounts: { id: string; name: string }[]; defaultAccountId: string; today: string; first: boolean }) {
  const [open, setOpen] = React.useState(first);
  const s = suggestions[0];
  const [amount, setAmount] = React.useState<number | null>(s?.cents ?? null);
  const [fee, setFee] = React.useState<number | null>(null);
  const [date, setDate] = React.useState(s?.date ?? "");
  const [from, setFrom] = React.useState(defaultAccountId);
  const c = useChange();
  if (!open) return <div><Button variant="secondary" onClick={() => setOpen(true)}>Add a loan</Button></div>;
  return (
    <form aria-label="Add a loan" noValidate className="flex max-w-2xl flex-col gap-4" onSubmit={(e) => {
      e.preventDefault();
      if (!amount) return c.setError({ message: "Enter the amount you borrowed", field: "principalCents" });
      if (fee == null) return c.setError({ message: "Enter Square’s fee. It’s on the loan’s page in your Square Dashboard.", field: "feeCents" });
      if (!date) return c.setError({ message: "Enter the day the money arrived", field: "startDate" });
      c.run(() => createLoanAction({ principalCents: amount, feeCents: fee, startDate: date, fromAccountId: from }), "Loan added", () => { setOpen(false); setFee(null); });
    }}>
      <Problem error={c.error} fields={["principalCents", "feeCents", "startDate", "fromAccountId"]} />
      {suggestions.length > 0 && (
        <div className="flex flex-col gap-2 text-sm">
          <p>{suggestions.length === 1 ? "This deposit looks like a Square loan:" : "These deposits look like Square loans. Choose one to start from:"}</p>
          <ul className="flex flex-wrap gap-2">
            {suggestions.map((x) => (
              <li key={x.lineId}><Button type="button" size="sm" variant="secondary" aria-pressed={amount === x.cents && date === x.date} onClick={() => { setAmount(x.cents); setDate(x.date); }}>{formatMoney(x.cents)}, {formatDate(x.date)}, {x.account}</Button></li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount borrowed" required error={c.err("principalCents")} help="What arrived in your bank, without the fee"><MoneyInput value={amount} onValueChange={setAmount} placeholder="0.00" /></Field>
        <Field label="Square’s fee" required error={c.err("feeCents")} help="The fixed fee from your loan agreement"><MoneyInput value={fee} onValueChange={setFee} placeholder="0.00" /></Field>
        <Field label="Date it arrived" required error={c.err("startDate")}><Input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} className="num" /></Field>
        <Field label="Repaid out of" required error={c.err("fromAccountId")} help={accounts.length === 1 ? "Square keeps repayments out of your card sales before paying out, so they come out of this account, not your bank" : "The account your Square sales go into before they’re paid out to your bank"}>
          <Select value={from} onChange={(e) => setFrom(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
        </Field>
      </div>
      {!!amount && !!fee && <p className="text-sm text-muted">You’ll repay <strong className="text-fg">{formatMoney(amount + fee)}</strong> in all. The fee is {((fee / amount) * 100).toFixed(1)}% of the loan; Square’s are usually 10% to 16%.</p>}
      <div className="flex gap-2">
        <Button type="submit" loading={c.pending}>Add the loan</Button>
        {!first && <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>}
      </div>
    </form>
  );
}

export function FileDeposit({ loanId }: { loanId: string }) {
  const c = useChange();
  return (
    <div className="flex flex-col gap-3">
      <Problem error={c.error} />{c.password}
      <div><Button size="sm" loading={c.pending} onClick={() => c.run((pw) => recordDepositAction(loanId, pw), "Filed as borrowed money")}>File it as borrowed money</Button></div>
    </div>
  );
}

export function RecordRepayments({ count, cents }: { count: number; cents: number }) {
  const c = useChange();
  return (
    <div className="flex flex-col gap-3">
      <Problem error={c.error} />{c.password}
      <div><Button loading={c.pending} onClick={() => c.run((pw) => recordRepaymentsAction(pw), (d) => `Recorded ${formatMoney(d?.cents ?? 0)} of repayments`)}>Record {formatMoney(cents)} of repayments</Button></div>
      <p className="text-xs text-muted">Makes {count === 1 ? "one journal entry" : `${count} journal entries, one for each month`}. You can void {count === 1 ? "it" : "them"} like any other.</p>
    </div>
  );
}

export function LoanTools({ loanId, owed, today, name }: { loanId: string; owed: number; today: string; name: string }) {
  const [open, setOpen] = React.useState<"owed" | "remove" | null>(null);
  const [left, setLeft] = React.useState<number | null>(null);
  const [date, setDate] = React.useState(today);
  const c = useChange();
  if (open === "owed") return (
    <form aria-label={`Match Square’s balance for the ${name}`} noValidate className="flex max-w-2xl flex-col gap-4" onSubmit={(e) => {
      e.preventDefault();
      if (left == null) return c.setError({ message: "Enter what Square says is left. Enter 0 if it’s paid off.", field: "owedCents" });
      c.run((pw) => setOwedAction(loanId, { owedCents: left, date }, pw), "The loan now matches Square", () => { setOpen(null); setLeft(null); });
    }}>
      <p className="text-sm text-muted">Your Square Dashboard shows what’s left on the loan. Enter it here and Levelstone records the difference from the {formatMoney(owed)} in your books.</p>
      <Problem error={c.error} fields={["owedCents", "date"]} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Square says is left" required error={c.err("owedCents")}><MoneyInput value={left} onValueChange={setLeft} placeholder="0.00" /></Field>
        <Field label="As of" required error={c.err("date")}><Input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} className="num" /></Field>
      </div>
      {c.password}
      <div className="flex gap-2"><Button type="submit" loading={c.pending}>Record the difference</Button><Button type="button" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button></div>
    </form>
  );
  if (open === "remove") return (
    <div className="flex flex-col gap-3">
      <Problem error={c.error} />
      <p className="text-sm">Stop tracking the {name}? Everything recorded stays in your books. If you add it again, those entries are counted again.</p>
      <div className="flex gap-2"><Button variant="danger" loading={c.pending} onClick={() => c.run(() => deleteLoanAction(loanId), "No longer tracked")}>Stop tracking</Button><Button variant="ghost" onClick={() => setOpen(null)}>Cancel</Button></div>
    </div>
  );
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" onClick={() => setOpen("owed")}>Match Square’s balance</Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen("remove")}>Stop tracking</Button>
    </div>
  );
}
