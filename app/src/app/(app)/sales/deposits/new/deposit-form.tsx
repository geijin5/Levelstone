"use client";
import * as React from "react";
import Link from "next/link";
import {
  Amount, Banner, Button, Checkbox, DatePicker, Field, FormShell, Input, Select, Table, TBody, Td, Th, THead, Tr, Textarea, buttonStyles, formatDate, formatMoney,
} from "@/components/ui";
import { saveDeposit, saveDepositEdit } from "../../actions";

/** a saved deposit being changed: its own payments are in `pending` too, ticked */
export type DepositInitial = { id: string; version: number; accountId: string; txnDate: string; memo: string; itemIds: string[]; lockedReason: string | null };

export type Pending = { id: string; kind: string; number: string | null; date: string; customer: string | null; method: string | null; cents: number };

/**
 * S37: pick the payments that went to the bank together (one slip, one line on the statement).
 * They leave Payments to deposit and land in the bank account as a single deposit.
 */
export function DepositForm({ pending, banks, today, initial }: { pending: Pending[]; banks: { id: string; name: string }[]; today: string; initial?: DepositInitial }) {
  const ini = initial;
  const [chosen, setChosen] = React.useState<Set<string>>(() => new Set(ini?.itemIds ?? []));
  const [accountId, setAccountId] = React.useState(ini?.accountId ?? banks[0]?.id ?? "");
  const [date, setDate] = React.useState<string | null>(ini?.txnDate ?? today);
  const [memo, setMemo] = React.useState(ini?.memo ?? "");
  const [needsPassword, setNeedsPassword] = React.useState(false);
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [saving, start] = React.useTransition();

  const total = pending.filter((p) => chosen.has(p.id)).reduce((s, p) => s + p.cents, 0);
  const all = pending.length > 0 && chosen.size === pending.length;
  const toggle = (id: string, on: boolean) => setChosen((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const err = (f: string) => (error?.field === f ? error.message : undefined);

  function submit() {
    setError(null);
    if (!accountId) return setError({ message: "Choose the bank account", field: "accountId" });
    if (!date) return setError({ message: "Enter the deposit date", field: "txnDate" });
    if (chosen.size === 0) return setError({ message: ini ? "Keep at least one payment in the deposit. To undo it altogether, void it." : "Tick the payments that went into this deposit" });
    start(async () => {
      const input = { accountId, txnDate: date, memo, itemIds: [...chosen] };
      const r = ini ? await saveDepositEdit(ini.id, input, needsPassword ? password : null, ini.version) : await saveDeposit(input, needsPassword ? password : null);
      if (r && !r.ok) {
        if (r.field === "closingPassword") setNeedsPassword(true);
        setError({ message: r.message, field: r.field });
      }
    });
  }

  return (
    <div className="flex min-h-[calc(100dvh-var(--ds-size-topbar))] flex-col">
      <FormShell
        title="Bank deposit"
        meta={ini ? "Editing" : "New"}
        balance={<><span className="text-xs text-muted">Deposit total</span><div className="num text-xl font-bold" aria-live="polite">{formatMoney(total)}</div></>}
        banner={error && !["accountId", "txnDate"].includes(error.field ?? "") ? <Banner tone="danger" title="This deposit wasn't saved">{error.message}</Banner>
          : ini?.lockedReason ? <Banner tone="info" title="Total and account are fixed">{ini.lockedReason}</Banner> : undefined}
        footerLeft={<Link href={ini ? `/sales/deposits/${ini.id}` : "/sales"} className={buttonStyles({ variant: "secondary" })}>Cancel</Link>}
        footerRight={<Button onClick={submit} loading={saving} disabled={pending.length === 0}>{ini ? "Save changes" : "Save"}</Button>}
      >
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Bank account" required error={err("accountId")}>
              <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={!!ini?.lockedReason}>
                {banks.length === 0 && <option value="">No bank accounts yet</option>}
                {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="Deposit date" required error={err("txnDate")} help="The date on the deposit slip or statement">
              <DatePicker value={date} onChange={setDate} />
            </Field>
          </div>

          <section aria-labelledby="waiting" className="flex flex-col gap-2">
            <h2 id="waiting" className="text-base font-semibold">{ini ? "Payments in this deposit, and ones still waiting" : "Payments waiting to be deposited"}</h2>
            {pending.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border-strong px-4 py-8 text-center text-sm text-muted">
                Nothing is waiting. Payments and sales receipts you save to Payments to deposit show up here.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table>
                  <caption className="sr-only">Tick the payments in this deposit</caption>
                  <THead>
                    <tr>
                      <Th className="w-10">
                        <Checkbox aria-label="Select all" checked={all ? true : chosen.size ? "indeterminate" : false} onCheckedChange={(c) => setChosen(c === true ? new Set(pending.map((p) => p.id)) : new Set())} />
                      </Th>
                      <Th className="hidden md:table-cell">Date</Th><Th className="hidden md:table-cell">Type</Th><Th className="hidden md:table-cell">No.</Th><Th>Customer</Th><Th className="hidden md:table-cell">Method</Th><Th numeric>Amount</Th>
                    </tr>
                  </THead>
                  <TBody>
                    {pending.map((p) => {
                      const label = `${p.kind}${p.number ? ` ${p.number}` : ""}${p.customer ? ` from ${p.customer}` : ""}, ${formatMoney(p.cents)}`;
                      return (
                        <Tr key={p.id}>
                          <Td><Checkbox aria-label={label} checked={chosen.has(p.id)} onCheckedChange={(c) => toggle(p.id, c === true)} /></Td>
                          <Td className="num hidden whitespace-nowrap md:table-cell">{formatDate(p.date)}</Td>
                          <Td className="hidden md:table-cell">{p.kind}</Td>
                          <Td className="num hidden md:table-cell">{p.number}</Td>
                          <Td className="max-w-[36vw] truncate max-md:py-1 md:max-w-56" title={p.customer ?? undefined}>{p.customer}<span className="num block text-xs text-muted md:hidden">{formatDate(p.date)}</span></Td>
                          <Td className="hidden text-muted md:table-cell">{p.method}</Td>
                          <Td numeric><Amount cents={p.cents} /></Td>
                        </Tr>
                      );
                    })}
                  </TBody>
                </Table>
              </div>
            )}
            <p className="text-sm text-muted">{chosen.size} of {pending.length} selected</p>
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
