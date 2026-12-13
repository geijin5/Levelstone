"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Paperclip } from "lucide-react";
import { Banner, Button, Card, Field, Input, MoneyInput, Select, formatDate, useToast } from "@/components/ui";
import type { InboxItem } from "@/lib/services/inbox";
import type { ReceiptMatch } from "@/lib/services/receipt-match";
import { ReceiptMatches, useReceiptMatches } from "../receipt-matches";
import { addFromInbox, attachFromInbox, inboxStatusAction } from "./actions";

type Opt = { value: string; label: string };
export type InboxLists = { vendors: Opt[]; categories: Opt[]; payFrom: { id: string; name: string }[] };

/** the date the form starts with: the receipt's, or the day it arrived */
const inboxDate = (item: InboxItem, today: string) => (item.date_guess && item.date_guess <= today ? item.date_guess : item.received_at.slice(0, 10));

export function InboxCard({ item, lists, today, canWrite, found }: { item: InboxItem; lists: InboxLists; today: string; canWrite: boolean; /** already in the books, for the amount and date it starts with */ found: ReceiptMatch[] }) {
  const router = useRouter();
  const toast = useToast();
  const n = item.id.slice(0, 8);
  const [kind, setKind] = React.useState<"expense" | "bill">("expense");
  const [vendorId, setVendor] = React.useState(item.vendor_guess_id ?? "");
  const [date, setDate] = React.useState(inboxDate(item, today));
  const [due, setDue] = React.useState("");
  const [payFrom, setPayFrom] = React.useState(lists.payFrom[0]?.id ?? "");
  const [accountId, setAccount] = React.useState("");
  const [amount, setAmount] = React.useState<number | null>(item.amount_guess_cents);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const matches = useReceiptMatches({ amountCents: amount, date, vendorId: vendorId || null }, found);
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  const title = item.subject || "(no subject)";
  return (
    <Card title={title}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">From {item.from_name ? `${item.from_name} <${item.from_email}>` : item.from_email ?? "unknown"}, {formatDate(item.received_at.slice(0, 10))}</p>
        {item.files.length > 0 ? (
          <ul className="flex flex-wrap gap-2" aria-label={`Files with ${title}`}>
            {item.files.map((f) => <li key={f.id}><a href={`/api/attachments/${f.id}`} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-sm text-accent hover:underline"><Paperclip aria-hidden className="size-3.5" />{f.file_name}</a></li>)}
          </ul>
        ) : <p className="text-sm text-muted">No files came with it.</p>}
        {item.body_text && <details><summary className="cursor-pointer text-sm text-accent">Show the email</summary><pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-surface p-3 text-xs">{item.body_text}</pre></details>}
        {item.status === "new" && canWrite && (
          <form aria-label={`Add ${title}`} noValidate className="flex flex-col gap-3" onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (!accountId) return setError({ message: "Choose a category", field: "accountId" });
            if (!amount || amount <= 0) return setError({ message: "Enter the amount", field: "amountCents" });
            start(async () => {
              const r = await addFromInbox(item.id, { kind, vendorId: vendorId || null, txnDate: date, dueDate: kind === "bill" ? due || date : null, paymentAccountId: kind === "expense" ? payFrom : null, accountId, amountCents: amount });
              if (!r.ok) { setError(r); return; }
              toast({ tone: "success", title: kind === "bill" ? "Bill added, with its files" : "Expense added, with its files" });
              router.push(r.data!.href);
            });
          }}>
            {error && !["accountId", "amountCents", "vendorId", "paymentAccountId"].includes(error.field ?? "") && <Banner tone="danger" title="Not added">{error.message}</Banner>}
            <ReceiptMatches matches={matches} busy={pending} onUse={(m) => start(async () => {
              setError(null);
              const r = await attachFromInbox(item.id, m.id);
              if (!r.ok) { setError(r); return; }
              toast({ tone: "success", title: r.data!.files ? "Receipt attached" : "Marked as added", description: r.data!.files ? undefined : "The email had no files to attach." });
              router.push(r.data!.href);
            })} />
            <fieldset className="flex gap-4 text-sm">
              <legend className="sr-only">What is it</legend>
              <label className="flex items-center gap-2"><input type="radio" name={`kind-${n}`} checked={kind === "expense"} onChange={() => setKind("expense")} className="accent-(--ds-color-accent)" />Already paid (expense)</label>
              <label className="flex items-center gap-2"><input type="radio" name={`kind-${n}`} checked={kind === "bill"} onChange={() => setKind("bill")} className="accent-(--ds-color-accent)" />To pay later (bill)</label>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Vendor" required={kind === "bill"} error={err("vendorId")}>
                <Select value={vendorId} onChange={(e) => setVendor(e.target.value)}>
                  <option value="">{kind === "bill" ? "Choose a vendor" : "None"}</option>
                  {lists.vendors.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                </Select>
              </Field>
              <Field label="Category" required error={err("accountId")}>
                <Select value={accountId} onChange={(e) => setAccount(e.target.value)}>
                  <option value="">Choose a category</option>
                  {lists.categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </Select>
              </Field>
              <Field label="Amount" required error={err("amountCents")} help={item.amount_guess_cents ? "Read from the email. Check it." : undefined}><MoneyInput value={amount} onValueChange={setAmount} placeholder="0.00" /></Field>
              <Field label={kind === "bill" ? "Bill date" : "Date paid"} required><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="num" /></Field>
              {kind === "expense" ? (
                <Field label="Paid from" required error={err("paymentAccountId")}>
                  <Select value={payFrom} onChange={(e) => setPayFrom(e.target.value)}>
                    {lists.payFrom.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </Select>
                </Field>
              ) : (
                <Field label="Due date"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="num" /></Field>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={pending}>{kind === "bill" ? "Add bill" : "Add expense"}</Button>
              <Button type="button" variant="ghost" disabled={pending} onClick={() => start(async () => {
                const r = await inboxStatusAction(item.id, "dismissed");
                if (!r.ok) { setError(r); return; }
                toast({ tone: "success", title: "Moved out of the inbox" });
                router.refresh();
              })}>Not a bill: dismiss</Button>
            </div>
          </form>
        )}
        {item.status === "dismissed" && canWrite && (
          <div><Button variant="secondary" size="sm" disabled={pending} onClick={() => start(async () => { await inboxStatusAction(item.id, "new"); router.refresh(); })}>Back to the inbox</Button></div>
        )}
        {item.status === "done" && item.transaction_id && <p className="text-sm"><a className="text-accent underline underline-offset-2" href={`/expenses/${item.txn_type === "bill" ? "bills" : "expenses"}/${item.transaction_id}`}>See the {item.txn_type === "bill" ? "bill" : "expense"}</a></p>}
      </div>
    </Card>
  );
}
