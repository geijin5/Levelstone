"use client";
import * as React from "react";
import Link from "next/link";
import {
  Amount, Banner, Button, Checkbox, DatePicker, Field, FormShell, Input, Select, StatusPill, buttonStyles, formatDate, formatMoney,
} from "@/components/ui";
import type { OpenBill } from "@/lib/services/purchases";
import { moneyToCents } from "../purchase-form";
import { savePayBills } from "../actions";

type Row = { on: boolean; pay: string };

/**
 * S31: tick the bills you're paying today. Each vendor gets one payment (one check, one transfer)
 * covering their ticked bills. Unused vendor credit comes off first, oldest credit first.
 */
export function PayBillsForm({
  bills, credits, payFrom, methods, today, vendorId,
}: {
  bills: OpenBill[];
  credits: Record<string, number>;
  payFrom: { id: string; name: string; isCard: boolean; balanceCents: number }[];
  methods: { id: string; name: string }[];
  today: string;
  vendorId: string | null;
}) {
  const [accountId, setAccountId] = React.useState(payFrom[0]?.id ?? "");
  const [date, setDate] = React.useState<string | null>(today);
  const [methodId, setMethodId] = React.useState("");
  const [checkNo, setCheckNo] = React.useState("");
  const [vendor, setVendor] = React.useState<string>(vendorId ?? "");
  const [useCredits, setUseCredits] = React.useState(true);
  const [rows, setRows] = React.useState<Record<string, Row>>(() => Object.fromEntries(bills.map((b) => [b.id, { on: !!vendorId && b.vendor_id === vendorId, pay: "" }])));
  const [needsPassword, setNeedsPassword] = React.useState(false);
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [saving, start] = React.useTransition();

  const acct = payFrom.find((a) => a.id === accountId);
  const shown = bills.filter((b) => !vendor || b.vendor_id === vendor);
  const vendors = [...new Map(bills.map((b) => [b.vendor_id, b.vendor])).entries()];

  // credit per ticked bill: each vendor's credit is used on their bills in due-date order
  const creditFor = React.useMemo(() => {
    const left = { ...credits };
    const out: Record<string, number> = {};
    for (const b of bills) {
      if (!rows[b.id]?.on || !useCredits) continue;
      const c = Math.min(left[b.vendor_id] ?? 0, b.balance_cents);
      if (c > 0) { out[b.id] = c; left[b.vendor_id] -= c; }
    }
    return out;
  }, [bills, credits, rows, useCredits]);

  const payFor = (b: OpenBill) => {
    const r = rows[b.id];
    if (!r?.on) return 0;
    if (r.pay.trim() === "") return b.balance_cents - (creditFor[b.id] ?? 0);
    return moneyToCents(r.pay);
  };
  const ticked = bills.filter((b) => rows[b.id]?.on);
  const totalPay = ticked.reduce((s, b) => s + (payFor(b) ?? 0), 0);
  const totalCredit = ticked.reduce((s, b) => s + (creditFor[b.id] ?? 0), 0);
  const short = acct && !acct.isCard && totalPay > acct.balanceCents;
  const allShown = shown.length > 0 && shown.every((b) => rows[b.id]?.on);
  const setRow = (id: string, p: Partial<Row>) => setRows((rs) => ({ ...rs, [id]: { ...rs[id], ...p } }));

  function submit() {
    setError(null);
    if (!accountId) return setError({ message: "Choose the account you paid from", field: "paymentAccountId" });
    if (!date) return setError({ message: "Enter the payment date", field: "txnDate" });
    if (ticked.length === 0) return setError({ message: "Tick the bills you're paying" });
    for (const b of ticked) {
      const p = payFor(b);
      const c = creditFor[b.id] ?? 0;
      if (p == null || p < 0) return setError({ message: `Bill ${b.doc_number ?? `from ${b.vendor}`}: enter a payment like 120.00` });
      if (p + c > b.balance_cents) {
        const which = `Bill ${b.doc_number ?? `from ${b.vendor}`}`;
        return setError({
          message: c > 0
            ? `${which}: ${formatMoney(c)} of credit comes off first, so pay at most ${formatMoney(b.balance_cents - c)}. To pay it all in money, untick “Use vendor credits first”.`
            : `${which}: that's more than the ${formatMoney(b.balance_cents)} left to pay`,
        });
      }
      if (p + c === 0) return setError({ message: `Bill ${b.doc_number ?? `from ${b.vendor}`}: enter an amount, or untick it` });
    }
    start(async () => {
      const r = await savePayBills(
        {
          paymentAccountId: accountId, txnDate: date, paymentMethodId: methodId || null, startingCheckNo: acct?.isCard ? null : checkNo.trim() || null,
          bills: ticked.map((b) => ({ billId: b.id, payCents: payFor(b)!, creditCents: creditFor[b.id] ?? 0 })),
        },
        needsPassword ? password : null,
      );
      if (r && !r.ok) {
        if (r.field === "closingPassword") setNeedsPassword(true);
        setError({ message: r.message, field: r.field });
      }
    });
  }

  return (
    <div className="flex min-h-[calc(100dvh-var(--ds-size-topbar))] flex-col">
      <FormShell
        title="Pay bills"
        meta={`${ticked.length} selected`}
        balance={<><span className="text-xs text-muted">Total payment</span><div className="num text-xl font-bold" aria-live="polite">{formatMoney(totalPay)}</div></>}
        banner={error && !["paymentAccountId", "txnDate"].includes(error.field ?? "") ? <Banner tone="danger" title="Nothing was paid">{error.message}</Banner> : undefined}
        footerLeft={<Link href="/expenses" className={buttonStyles({ variant: "secondary" })}>Cancel</Link>}
        footerRight={<Button onClick={submit} loading={saving} disabled={bills.length === 0}>Save payments</Button>}
      >
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Pay from" required error={error?.field === "paymentAccountId" ? error.message : undefined} help={acct ? `Balance ${formatMoney(acct.balanceCents)}${acct.isCard ? " owed" : ""}` : undefined}>
              <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {payFrom.length === 0 && <option value="">No bank or card accounts yet</option>}
                {payFrom.map((a) => <option key={a.id} value={a.id}>{a.name}{a.isCard ? " (card)" : ""}</option>)}
              </Select>
            </Field>
            <Field label="Payment date" required error={error?.field === "txnDate" ? error.message : undefined}><DatePicker value={date} onChange={setDate} /></Field>
            <Field label="Payment method">
              <Select value={methodId} onChange={(e) => setMethodId(e.target.value)}>
                <option value="">Not recorded</option>
                {methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
            {!acct?.isCard && (
              <Field label="First check no." help="Optional. Each vendor's payment takes the next number.">
                <Input inputMode="numeric" value={checkNo} onChange={(e) => setCheckNo(e.target.value.replace(/\D/g, ""))} maxLength={12} />
              </Field>
            )}
          </div>

          {short && <Banner tone="warning" title="More than the balance in this account">{acct!.name} has {formatMoney(acct!.balanceCents)} in your books. You can still save if the money is there at the bank.</Banner>}

          <section aria-labelledby="bills-h" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 id="bills-h" className="text-base font-semibold">Open bills</h2>
              <div className="flex flex-wrap items-end gap-4">
                {Object.keys(credits).length > 0 && (
                  <label className="flex items-center gap-2 text-sm"><Checkbox checked={useCredits} onCheckedChange={(c) => setUseCredits(c === true)} />Use vendor credits first</label>
                )}
                <Field label="Vendor" className="min-w-48">
                  <Select value={vendor} onChange={(e) => setVendor(e.target.value)}>
                    <option value="">All vendors</option>
                    {vendors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                  </Select>
                </Field>
              </div>
            </div>
            {bills.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border-strong px-4 py-8 text-center text-sm text-muted">No bills to pay. Bills you enter show up here until they’re paid.</p>
            ) : (
              <div className="rounded-lg border border-border">
                <div className="hidden grid-cols-[2.5rem_minmax(0,1.4fr)_6rem_7rem_7rem_6rem_8rem] gap-3 border-b border-border bg-surface px-3 py-2 text-xs font-semibold text-muted uppercase md:grid">
                  <Checkbox aria-label="Select all shown" checked={allShown} onCheckedChange={(c) => setRows((rs) => ({ ...rs, ...Object.fromEntries(shown.map((b) => [b.id, { ...rs[b.id], on: c === true }])) }))} />
                  <span aria-hidden>Vendor and bill</span><span aria-hidden>Due</span><span aria-hidden className="text-right">Open</span><span aria-hidden className="text-right">Credit</span><span aria-hidden /><span aria-hidden className="text-right">Payment</span>
                </div>
                <ul className="divide-y divide-border">
                  {shown.map((b) => {
                    const r = rows[b.id];
                    const label = `${b.vendor}, bill ${b.doc_number ?? "without a number"}, ${formatMoney(b.balance_cents)} open`;
                    const p = payFor(b);
                    return (
                      <li key={b.id} className="grid grid-cols-[2.5rem_minmax(0,1fr)_7rem] items-center gap-x-3 gap-y-2 px-3 py-3 md:grid-cols-[2.5rem_minmax(0,1.4fr)_6rem_7rem_7rem_6rem_8rem]">
                        <Checkbox aria-label={label} checked={r.on} onCheckedChange={(c) => setRow(b.id, { on: c === true, pay: "" })} />
                        <div className="min-w-0">
                          <span className="block font-semibold wrap-anywhere">{b.vendor}</span>
                          <span className="block text-xs text-muted">{b.doc_number ? `Bill ${b.doc_number}` : "Bill"} · {formatDate(b.txn_date)}<span className="md:hidden">{b.due_date ? ` · due ${formatDate(b.due_date)}` : ""}</span></span>
                        </div>
                        <span className="num hidden text-sm md:block">{b.due_date ? formatDate(b.due_date) : ""}</span>
                        <span className="num text-right text-sm md:order-none"><Amount cents={b.balance_cents} /></span>
                        <div className="col-start-2 flex flex-wrap items-center gap-2 md:contents">
                          <span className="num text-sm text-muted md:text-right">{creditFor[b.id] ? <><span className="md:hidden">Credit </span><Amount cents={-creditFor[b.id]} /></> : <span className="hidden md:inline">—</span>}</span>
                          <span>{b.overdue && <StatusPill status="overdue" />}</span>
                        </div>
                        <Input
                          aria-label={`Payment for ${label}`}
                          inputMode="decimal"
                          className="num text-right"
                          disabled={!r.on}
                          placeholder="0.00"
                          value={r.on && r.pay === "" && p != null ? (p / 100).toFixed(2) : r.pay}
                          onChange={(e) => setRow(b.id, { pay: e.target.value })}
                          aria-invalid={r.on && p == null ? true : undefined}
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <dl className="flex flex-wrap justify-end gap-x-8 gap-y-1 text-sm">
              {totalCredit > 0 && <><dt className="text-muted">Credits applied</dt><dd className="num"><Amount cents={totalCredit} /></dd></>}
              <dt className="text-muted">Total payment</dt><dd className="num font-bold"><Amount cents={totalPay} /></dd>
            </dl>
          </section>

          {needsPassword && (
            <Field label="Closing password" error={error?.field === "closingPassword" ? error.message : undefined} className="max-w-xs" help="The date is on or before your closing date">
              <Input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          )}
        </div>
      </FormShell>
    </div>
  );
}
