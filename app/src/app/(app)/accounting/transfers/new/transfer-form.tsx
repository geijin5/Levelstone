"use client";
import * as React from "react";
import Link from "next/link";
import { Banner, Button, DatePicker, Field, FormShell, Input, MoneyInput, Select, Textarea, buttonStyles, formatMoney } from "@/components/ui";
import { saveTransfer } from "../../actions";

type Acct = { id: string; name: string; balance_cents: number };

/** S36: money from one of your accounts to another. No income or expense: just a move. */
export function TransferForm({ accounts, today }: { accounts: Acct[]; today: string }) {
  const [fromId, setFromId] = React.useState("");
  const [toId, setToId] = React.useState("");
  const [amount, setAmount] = React.useState<number | null>(null);
  const [txnDate, setTxnDate] = React.useState<string | null>(today);
  const [memo, setMemo] = React.useState("");
  const [needsPassword, setNeedsPassword] = React.useState(false);
  const [closingPassword, setClosingPassword] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const fieldError = (f: string) => (error?.field === f ? error.message : undefined);
  const bal = (id: string) => accounts.find((a) => a.id === id)?.balance_cents;

  function submit() {
    setError(null);
    if (!fromId) return setError({ message: "Choose where the money comes from", field: "fromAccountId" });
    if (!toId) return setError({ message: "Choose where the money goes", field: "toAccountId" });
    if (fromId === toId) return setError({ message: "Choose two different accounts", field: "toAccountId" });
    if (!amount) return setError({ message: "Enter an amount", field: "amountCents" });
    if (!txnDate) return setError({ message: "Enter the date", field: "txnDate" });
    start(async () => {
      const r = await saveTransfer({ fromAccountId: fromId, toAccountId: toId, amountCents: amount, txnDate, memo }, needsPassword ? closingPassword : null);
      if (r && !r.ok) {
        if (r.field === "closingPassword") setNeedsPassword(true);
        setError({ message: r.message, field: r.field });
      }
    });
  }

  const select = (value: string, onChange: (v: string) => void, other: string) => (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose an account</option>
      {accounts.filter((a) => a.id !== other).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
    </Select>
  );

  return (
    <div className="flex min-h-[calc(100dvh-var(--ds-size-topbar))] flex-col">
      <FormShell
        title="Transfer"
        balance={<><span className="text-xs text-muted">Amount</span><div className="num text-xl font-bold">{formatMoney(amount ?? 0)}</div></>}
        banner={error && !error.field ? <Banner tone="danger" title="This transfer wasn't saved">{error.message}</Banner> : undefined}
        footerLeft={<Link href="/accounting/accounts" className={buttonStyles({ variant: "secondary" })}>Cancel</Link>}
        footerRight={<Button onClick={submit} loading={pending}>Save</Button>}
      >
        <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
          <Field label="From" required error={fieldError("fromAccountId")} help={fromId ? `Balance ${formatMoney(bal(fromId) ?? 0)}` : undefined}>{select(fromId, setFromId, toId)}</Field>
          <Field label="To" required error={fieldError("toAccountId")} help={toId ? `Balance ${formatMoney(bal(toId) ?? 0)}` : undefined}>{select(toId, setToId, fromId)}</Field>
          <Field label="Amount" required error={fieldError("amountCents")}><MoneyInput value={amount} onValueChange={setAmount} placeholder="0.00" /></Field>
          <Field label="Date" required error={fieldError("txnDate")}><DatePicker value={txnDate} onChange={setTxnDate} /></Field>
          <Field label="Memo" className="sm:col-span-2"><Textarea value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={4000} rows={2} /></Field>
          {needsPassword && (
            <Field label="Closing password" error={fieldError("closingPassword")}>
              <Input type="password" autoComplete="off" value={closingPassword} onChange={(e) => setClosingPassword(e.target.value)} />
            </Field>
          )}
        </div>
      </FormShell>
    </div>
  );
}
