"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Field, Input, MoneyInput, Select, formatDate, useToast } from "@/components/ui";
import { recordTaxPaymentAction } from "./actions";

type Period = { start: string; end: string; dueCents: number };

/** paying an agency: from which account, when, how much, and for which period */
export function PayTax({ agencyId, agency, periods, accounts, today }: { agencyId: string; agency: string; periods: Period[]; accounts: { id: string; name: string }[]; today: string }) {
  const router = useRouter();
  const toast = useToast();
  // the oldest finished period with something still to pay, else the latest finished one
  const first = periods.find((p) => p.dueCents > 0) ?? periods[0];
  const [open, setOpen] = React.useState(false);
  const [period, setPeriod] = React.useState(first ? first.start : "");
  const [amount, setAmount] = React.useState<number | null>(first && first.dueCents > 0 ? first.dueCents : null);
  const [date, setDate] = React.useState(today);
  const [from, setFrom] = React.useState(accounts[0]?.id ?? "");
  const [needPw, setNeedPw] = React.useState(false);
  const [pw, setPw] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  if (!open) return <div><Button variant="secondary" onClick={() => setOpen(true)}>Record a payment</Button></div>;
  const p = periods.find((x) => x.start === period);
  return (
    <form aria-label={`Pay ${agency}`} noValidate className="flex max-w-2xl flex-col gap-4" onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      if (!amount) return setError({ message: "Enter the amount you paid", field: "amountCents" });
      if (!from) return setError({ message: "Choose the account you paid from", field: "bankAccountId" });
      start(async () => {
        const r = await recordTaxPaymentAction({ agencyId, bankAccountId: from, txnDate: date, amountCents: amount, periodStart: p?.start ?? null, periodEnd: p?.end ?? null }, needPw ? pw : null);
        if (!r.ok) {
          if (r.field === "closingPassword") setNeedPw(true);
          return setError(r);
        }
        toast({ tone: "success", title: `Payment to ${agency} recorded` });
        setOpen(false);
        router.refresh();
      });
    }}>
      {error && !["amountCents", "bankAccountId", "txnDate", "closingPassword"].includes(error.field ?? "") && <Banner tone="danger" title="Not saved">{error.message}</Banner>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="For the period">
          <Select value={period} onChange={(e) => { setPeriod(e.target.value); const n = periods.find((x) => x.start === e.target.value); if (n && n.dueCents > 0) setAmount(n.dueCents); }}>
            {periods.map((x) => <option key={x.start} value={x.start}>{formatDate(x.start)} to {formatDate(x.end)}</option>)}
            <option value="">Not for one period</option>
          </Select>
        </Field>
        <Field label="Amount paid" required error={err("amountCents")} help={p && p.dueCents > 0 ? "What’s left of the tax collected in that period" : undefined}>
          <MoneyInput value={amount} onValueChange={setAmount} placeholder="0.00" />
        </Field>
        <Field label="Date paid" required error={err("txnDate")}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="num" /></Field>
        <Field label="Paid from" required error={err("bankAccountId")}>
          <Select value={from} onChange={(e) => setFrom(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
        </Field>
      </div>
      {needPw && (
        <Field label="Closing password" help="That date is in a period you’ve closed" error={err("closingPassword")} className="max-w-xs">
          <Input type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
      )}
      <p className="text-xs text-muted">This takes the payment out of the account you choose and off what you owe {agency}. If the payment is already on a bank statement in Levelstone, file that bank line to the agency’s sales tax payable account instead, so it isn’t counted twice.</p>
      <div className="flex gap-2">
        <Button type="submit" loading={pending}>Record payment</Button>
        <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}
