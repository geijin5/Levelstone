"use client";
import * as React from "react";
import Link from "next/link";
import {
  Amount, Banner, Button, DatePicker, EmptyState, Field, FormShell, Input, MoneyInput, Select, Table, TBody, Td, Th, THead, Tr, Textarea, buttonStyles, formatDate, formatMoney,
} from "@/components/ui";
import type { PayFrom } from "../../../purchase-form";
import { saveBillPaymentEdit } from "../../../actions";

export type EditableBill = { id: string; doc_number: string | null; txn_date: string; due_date: string | null; total_cents: number; open_cents: number; paid_here: number };

/** S31 for one saved payment: how much of it goes to each of the vendor's bills, and where it came from */
export function BillPaymentForm({
  id, vendor, bills, payFrom, methods, initial, today,
}: {
  id: string;
  vendor: string;
  /** the vendor's bills, with `open_cents` as it would be without this payment */
  bills: EditableBill[];
  payFrom: PayFrom[];
  methods: { id: string; name: string }[];
  initial: { version: number; accountId: string; txnDate: string; methodId: string | null; checkNo: string; memo: string; lockedReason: string | null };
  today: string;
}) {
  const locked = !!initial.lockedReason;
  const [accountId, setAccountId] = React.useState(initial.accountId);
  const [date, setDate] = React.useState<string | null>(initial.txnDate);
  const [methodId, setMethodId] = React.useState(initial.methodId ?? "");
  const [checkNo, setCheckNo] = React.useState(initial.checkNo);
  const [memo, setMemo] = React.useState(initial.memo);
  const [pay, setPay] = React.useState<Record<string, number>>(() => Object.fromEntries(bills.map((b) => [b.id, b.paid_here])));
  const [needsPassword, setNeedsPassword] = React.useState(false);
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [saving, start] = React.useTransition();

  const acct = payFrom.find((a) => a.id === accountId);
  const total = Object.values(pay).reduce((s, c) => s + c, 0);
  const original = bills.reduce((s, b) => s + b.paid_here, 0);
  const err = (f: string) => (error?.field === f ? error.message : undefined);

  function submit() {
    setError(null);
    if (!date) return setError({ message: "Enter the payment date", field: "txnDate" });
    const over = bills.find((b) => (pay[b.id] ?? 0) > b.open_cents);
    if (over) return setError({ message: `Bill ${over.doc_number ?? `of ${formatDate(over.txn_date)}`} only has ${formatMoney(over.open_cents)} left to pay` });
    if (total === 0) return setError({ message: "Enter an amount on at least one bill. To undo the payment altogether, void it." });
    if (locked && total !== original) return setError({ message: `The total has to stay ${formatMoney(original)}. ${initial.lockedReason}` });
    start(async () => {
      const r = await saveBillPaymentEdit(id, {
        paymentAccountId: accountId, txnDate: date, paymentMethodId: methodId || null, checkNo: checkNo.trim() || null, memo: memo || null,
        bills: Object.entries(pay).filter(([, c]) => c > 0).map(([billId, payCents]) => ({ billId, payCents })),
      }, needsPassword ? password : null, initial.version);
      if (r && !r.ok) {
        if (r.field === "closingPassword") setNeedsPassword(true);
        setError({ message: r.message, field: r.field });
      }
    });
  }

  return (
    <div className="flex min-h-[calc(100dvh-var(--ds-size-topbar))] flex-col">
      <FormShell
        title="Bill payment"
        meta={vendor}
        balance={<><span className="text-xs text-muted">Total paid</span><div className="num text-xl font-bold" aria-live="polite">{formatMoney(total)}</div></>}
        banner={
          error && !["txnDate", "paymentAccountId"].includes(error.field ?? "") ? <Banner tone="danger" title="This payment wasn't saved">{error.message}</Banner>
          : locked ? <Banner tone="info" title="Total and account are fixed">{initial.lockedReason}</Banner>
          : undefined
        }
        footerLeft={<Link href={`/expenses/bill-payments/${id}`} className={buttonStyles({ variant: "secondary" })}>Cancel</Link>}
        footerRight={<Button onClick={submit} loading={saving}>Save changes</Button>}
      >
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Paid from" required error={err("paymentAccountId")}>
              <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={locked}>
                {payFrom.map((a) => <option key={a.id} value={a.id}>{a.name}{a.isCard ? " (card)" : ""}</option>)}
              </Select>
            </Field>
            <Field label="Payment date" required error={err("txnDate")}><DatePicker value={date} onChange={setDate} disabled={locked} /></Field>
            <Field label="Payment method">
              <Select value={methodId} onChange={(e) => setMethodId(e.target.value)}>
                <option value="">Not recorded</option>
                {methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
            {!acct?.isCard && !acct?.own && (
              <Field label="Check no." help="Leave empty for a transfer">
                <Input value={checkNo} onChange={(e) => setCheckNo(e.target.value)} inputMode="numeric" maxLength={21} />
              </Field>
            )}
          </div>

          <section aria-labelledby="vendor-bills" className="flex flex-col gap-2">
            <h2 id="vendor-bills" className="text-base font-semibold">Bills from {vendor}</h2>
            {bills.length === 0 ? (
              <EmptyState title="No bills to pay" body="This vendor has no open bills. To undo the payment, void it." />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table>
                  <caption className="sr-only">How much of this payment goes to each bill</caption>
                  <THead>
                    <tr><Th>Bill</Th><Th className="hidden sm:table-cell">Date</Th><Th className="hidden md:table-cell">Due</Th><Th numeric className="hidden md:table-cell">Total</Th><Th numeric>Open before this payment</Th><Th numeric className="w-40">Payment</Th></tr>
                  </THead>
                  <TBody>
                    {bills.map((b) => {
                      const name = `bill ${b.doc_number ?? `of ${formatDate(b.txn_date)}`}`;
                      const v = pay[b.id] ?? 0;
                      return (
                        <Tr key={b.id} selected={v > 0}>
                          <Td className="whitespace-nowrap">{b.doc_number ?? "No number"}</Td>
                          <Td className="num hidden whitespace-nowrap sm:table-cell">{formatDate(b.txn_date)}</Td>
                          <Td className={`num hidden md:table-cell ${b.due_date && b.due_date < today ? "text-danger" : ""}`}>{b.due_date ? formatDate(b.due_date) : ""}</Td>
                          <Td numeric className="hidden md:table-cell"><Amount cents={b.total_cents} /></Td>
                          <Td numeric><Amount cents={b.open_cents} /></Td>
                          <Td numeric>
                            <MoneyInput aria-label={`Payment on ${name}`} value={v || null} onValueChange={(c) => setPay((p) => ({ ...p, [b.id]: c ?? 0 }))} placeholder="0.00" className="min-w-28" aria-invalid={v > b.open_cents || undefined} />
                          </Td>
                        </Tr>
                      );
                    })}
                  </TBody>
                </Table>
              </div>
            )}
          </section>

          <Field label="Memo" help="Only people in your books see this" className="max-w-2xl">
            <Textarea value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={4000} rows={2} />
          </Field>
          {needsPassword && (
            <Field label="Closing password" error={err("closingPassword")} className="max-w-xs" help="The date is on or before your closing date">
              <Input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          )}
        </div>
      </FormShell>
    </div>
  );
}
