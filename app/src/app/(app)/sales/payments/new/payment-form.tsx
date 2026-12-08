"use client";
import * as React from "react";
import Link from "next/link";
import {
  Amount, Banner, Button, Checkbox, Combobox, DatePicker, EmptyState, Field, FormShell, Input, MoneyInput, Select,
  Table, TBody, Td, Th, THead, Tr, Textarea, buttonStyles, formatDate, formatMoney, type ComboOption,
} from "@/components/ui";
import { autoApply } from "@/lib/ledger/post";
import type { OpenInvoice } from "@/lib/services/transactions";
import { loadOpenInvoices, savePayment, savePaymentEdit } from "../../actions";

/** a saved payment being changed; `open` lists its customer's invoices with this payment taken off them */
export type PaymentInitial = {
  id: string; version: number; customerId: string; txnDate: string; methodId: string | null; refNo: string; depositId: string; memo: string;
  amountCents: number; applied: Record<string, number>; open: OpenInvoice[];
  /** in a deposit, from a bank line, or a card payment: amount, account and customer stay */
  lockedReason: string | null;
};

export function PaymentForm({
  customers,
  methods,
  depositAccounts,
  defaultDepositId,
  today,
  presetCustomerId,
  presetInvoiceId,
  presetOpen,
  initial,
  customerEmails = {},
}: {
  customers: ComboOption[];
  methods: { id: string; name: string }[];
  depositAccounts: { id: string; name: string }[];
  defaultDepositId: string;
  today: string;
  presetCustomerId: string | null;
  presetInvoiceId: string | null;
  presetOpen: OpenInvoice[];
  initial?: PaymentInitial;
  /** each customer's email addresses, so the receipt box knows whether it can be ticked */
  customerEmails?: Record<string, string[]>;
}) {
  const ini = initial;
  const locked = !!ini?.lockedReason;
  const [customerId, setCustomerId] = React.useState<string | null>(ini?.customerId ?? presetCustomerId);
  const [open, setOpen] = React.useState<OpenInvoice[]>(ini?.open ?? presetOpen);
  const [loading, startLoading] = React.useTransition();
  const [txnDate, setTxnDate] = React.useState<string | null>(ini?.txnDate ?? today);
  const [methodId, setMethodId] = React.useState<string>(ini?.methodId ?? "");
  const [refNo, setRefNo] = React.useState(ini?.refNo ?? "");
  const [depositId, setDepositId] = React.useState(ini?.depositId ?? defaultDepositId);
  const [memo, setMemo] = React.useState(ini?.memo ?? "");
  // amount applied per invoice; the amount received defaults to what's applied
  const initialApplied = (list: OpenInvoice[]) =>
    Object.fromEntries(list.map((i) => [i.id, presetInvoiceId ? (i.id === presetInvoiceId ? i.balance_cents : 0) : 0]));
  const [applied, setApplied] = React.useState<Record<string, number>>(ini ? { ...Object.fromEntries(ini.open.map((i) => [i.id, 0])), ...ini.applied } : initialApplied(presetOpen));
  const [received, setReceived] = React.useState<number | null>(ini ? ini.amountCents : presetInvoiceId ? presetOpen.find((i) => i.id === presetInvoiceId)?.balance_cents ?? null : null);
  const [receivedTouched, setReceivedTouched] = React.useState(!!ini);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, startTransition] = React.useTransition();
  const [needsPassword, setNeedsPassword] = React.useState(false);
  const [password, setPassword] = React.useState("");
  // a new payment emails the customer a receipt unless unticked; ticked by default when they have an email
  const hasEmail = (id: string | null) => !!id && (customerEmails[id]?.length ?? 0) > 0;
  const [emailReceipt, setEmailReceipt] = React.useState(hasEmail(ini?.customerId ?? presetCustomerId));

  const appliedTotal = Object.values(applied).reduce((s, v) => s + v, 0);
  const amount = locked ? ini!.amountCents : receivedTouched ? received ?? 0 : appliedTotal;
  const unapplied = amount - appliedTotal;

  function chooseCustomer(id: string) {
    setCustomerId(id);
    setError(null);
    setEmailReceipt(hasEmail(id));
    if (ini && id === ini.customerId) {
      // back to the payment's own customer: its own applications come back too
      setOpen(ini.open);
      setApplied({ ...Object.fromEntries(ini.open.map((i) => [i.id, 0])), ...ini.applied });
      return;
    }
    startLoading(async () => {
      const list = await loadOpenInvoices(id);
      setOpen(list);
      setApplied(Object.fromEntries(list.map((i) => [i.id, 0])));
      setReceivedTouched(false);
      setReceived(null);
    });
  }

  /** typing the amount received spreads it over the oldest invoices first */
  function changeReceived(cents: number | null) {
    setReceivedTouched(true);
    setReceived(cents);
    const plan = autoApply(cents ?? 0, open.map((i) => ({ id: i.id, txnDate: i.txn_date, dueDate: i.due_date, balanceCents: i.balance_cents })));
    setApplied(Object.fromEntries(open.map((i) => [i.id, plan.find((p) => p.id === i.id)?.amountCents ?? 0])));
  }

  const setOne = (id: string, cents: number) => setApplied((a) => ({ ...a, [id]: cents }));

  function submit() {
    setError(null);
    if (!customerId) return setError({ message: "Choose a customer", field: "customerId" });
    if (!txnDate) return setError({ message: "Enter the payment date", field: "txnDate" });
    if (amount <= 0) return setError({ message: "Enter the amount received", field: "amountCents" });
    if (unapplied < 0) return setError({ message: "You've applied more than the amount received", field: "amountCents" });
    const over = open.find((i) => (applied[i.id] ?? 0) > i.balance_cents);
    if (over) return setError({ message: `Invoice ${over.doc_number} only has ${formatMoney(over.balance_cents)} left to pay` });
    startTransition(async () => {
      const r = await (ini ? (p: Parameters<typeof savePayment>[0]) => savePaymentEdit(ini.id, p, needsPassword ? password : null, ini.version) : (p: Parameters<typeof savePayment>[0]) => savePayment(p, { emailReceipt }))({
        customerId,
        txnDate,
        paymentMethodId: methodId || null,
        refNo: refNo || null,
        depositToAccountId: depositId,
        amountCents: amount,
        applications: Object.entries(applied).filter(([, c]) => c > 0).map(([invoiceId, amountCents]) => ({ invoiceId, amountCents })),
        memo: memo || null,
      });
      if (r && !r.ok) {
        if (r.field === "closingPassword") setNeedsPassword(true);
        setError({ message: r.message, field: r.field });
      }
    });
  }

  const fieldError = (f: string) => (error?.field === f ? error.message : undefined);
  const allChecked = open.length > 0 && open.every((i) => (applied[i.id] ?? 0) === i.balance_cents);
  const someChecked = open.some((i) => (applied[i.id] ?? 0) > 0);

  return (
    <div className="flex min-h-[calc(100dvh-var(--ds-size-topbar))] flex-col">
      <FormShell
        title={ini ? "Payment" : "Receive payment"}
        meta={ini ? (refNo ? `Ref. ${refNo}` : "Editing") : undefined}
        balance={<><span className="text-xs text-muted">Amount received</span><div className="num text-xl font-bold">{formatMoney(amount)}</div></>}
        banner={error && !["customerId", "txnDate", "amountCents", "depositToAccountId", "closingPassword"].includes(error.field ?? "") ? <Banner tone="danger" title="This payment wasn't saved">{error.message}</Banner>
          : ini?.lockedReason ? <Banner tone="info" title="Amount, account and customer are fixed">{ini.lockedReason}</Banner> : undefined}
        footerLeft={<Link href={ini ? `/sales/payments/${ini.id}` : "/sales"} className={buttonStyles({ variant: "secondary" })}>Cancel</Link>}
        footerRight={<Button onClick={submit} loading={pending}>{ini ? "Save changes" : "Save"}</Button>}
      >
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Customer" required error={fieldError("customerId")}>
              <Combobox label="Customer" options={customers} value={customerId} onChange={chooseCustomer} placeholder="Choose a customer" disabled={locked} />
            </Field>
            <Field label="Payment date" required error={fieldError("txnDate")}>
              <DatePicker value={txnDate} onChange={setTxnDate} />
            </Field>
            <Field label="Amount received" required error={fieldError("amountCents")}>
              <MoneyInput value={receivedTouched ? received : appliedTotal || null} onValueChange={changeReceived} placeholder="0.00" disabled={locked} />
            </Field>
            <Field label="Payment method">
              <Select value={methodId} onChange={(e) => setMethodId(e.target.value)}>
                <option value="">Not specified</option>
                {methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
            <Field label="Reference number" help="Check number or transfer reference">
              <Input value={refNo} onChange={(e) => setRefNo(e.target.value)} maxLength={40} />
            </Field>
            <Field label="Deposit to" required error={fieldError("depositToAccountId")} help="Hold payments until you deposit them together, or put them straight in a bank account">
              <Select value={depositId} onChange={(e) => setDepositId(e.target.value)} disabled={locked}>
                {depositAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
          </div>

          <section aria-labelledby="open-invoices" aria-busy={loading || undefined}>
            <h2 id="open-invoices" className="mb-2 text-sm font-semibold">Open invoices</h2>
            {!customerId ? (
              <EmptyState title="Choose a customer first" body="Their unpaid invoices show up here so you can apply the payment." />
            ) : loading ? (
              <div className="h-24 animate-pulse rounded-lg bg-surface-sunken" />
            ) : open.length === 0 ? (
              <EmptyState title="Nothing open for this customer" body="You can still record the payment. It stays as a credit they can use on their next invoice." />
            ) : (
              <div className="rounded-lg border border-border bg-bg">
                <Table>
                  <THead>
                    <tr>
                      <Th className="w-10">
                        <Checkbox
                          aria-label="Pay all open invoices in full"
                          checked={allChecked ? true : someChecked ? "indeterminate" : false}
                          onCheckedChange={(c) => { setReceivedTouched(false); setApplied(Object.fromEntries(open.map((i) => [i.id, c === true ? i.balance_cents : 0]))); }}
                        />
                      </Th>
                      <Th>Invoice</Th><Th>Date</Th><Th>Due</Th><Th numeric>Total</Th><Th numeric>{ini ? "Open before this payment" : "Open balance"}</Th><Th numeric className="w-40">Payment</Th>
                    </tr>
                  </THead>
                  <TBody>
                    {open.map((i) => {
                      const a = applied[i.id] ?? 0;
                      return (
                        <Tr key={i.id} selected={a > 0}>
                          <Td>
                            <Checkbox aria-label={`Pay invoice ${i.doc_number}`} checked={a > 0} onCheckedChange={(c) => { setReceivedTouched(false); setOne(i.id, c === true ? i.balance_cents : 0); }} />
                          </Td>
                          <Td>{i.doc_number}</Td>
                          <Td className="num">{formatDate(i.txn_date)}</Td>
                          <Td className={`num ${i.due_date && i.due_date < today ? "text-danger" : ""}`}>{i.due_date ? formatDate(i.due_date) : ""}{i.due_date && i.due_date < today && <span className="sr-only"> (overdue)</span>}</Td>
                          <Td numeric><Amount cents={i.total_cents} /></Td>
                          <Td numeric><Amount cents={i.balance_cents} /></Td>
                          <Td numeric>
                            <MoneyInput aria-label={`Payment on invoice ${i.doc_number}`} value={a || null} onValueChange={(c) => { setReceivedTouched(false); setOne(i.id, c ?? 0); }} placeholder="0.00" aria-invalid={a > i.balance_cents || undefined} />
                          </Td>
                        </Tr>
                      );
                    })}
                  </TBody>
                </Table>
              </div>
            )}
          </section>

          <div className="flex flex-col items-end gap-1 text-sm" aria-live="polite">
            <div className="flex gap-6"><span className="text-muted">Applied</span><Amount cents={appliedTotal} /></div>
            <div className="flex gap-6"><span className="text-muted">Left as credit</span><Amount cents={Math.max(unapplied, 0)} tone={unapplied < 0 ? "danger" : "default"} /></div>
          </div>

          <Field label="Memo" className="max-w-xl">
            <Textarea value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={4000} rows={2} />
          </Field>
          {!ini && (
            <div className="flex flex-col gap-1 text-sm">
              <Checkbox label="Email the customer a receipt" checked={emailReceipt} onCheckedChange={(c) => setEmailReceipt(c === true)} disabled={!customerId} />
              <p className="pl-6 text-xs text-muted">
                {!customerId ? "Choose a customer first."
                  : hasEmail(customerId) ? <>Goes to the address their invoice was sent to, or else {customerEmails[customerId]!.join(", ")}. Untick it for an old payment you’re only catching up on.</>
                  : "This customer has no email address on file. Add one to the customer to send receipts."}
              </p>
            </div>
          )}
          {needsPassword && (
            <Field label="Closing password" error={fieldError("closingPassword")} className="max-w-xs" help="The date is on or before your closing date">
              <Input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          )}
        </div>
      </FormShell>
    </div>
  );
}
