"use client";
import * as React from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import {
  Amount, Banner, Button, Checkbox, Combobox, DatePicker, Field, FormShell, IconButton, Input, MoneyInput,
  Table, TBody, Td, TFoot, Th, THead, Tr, Textarea, buttonStyles, cn, formatMoney, type ComboOption,
} from "@/components/ui";
import { saveJournalEdit, saveJournalEntry } from "../../actions";

type Line = { key: number; accountId: string | null; debit: number | null; credit: number | null; description: string; contactId: string | null };
let k = 0;
const blank = (): Line => ({ key: ++k, accountId: null, debit: null, credit: null, description: "", contactId: null });

/** a saved entry being edited */
export type JournalInitial = {
  id: string; version: number; txnDate: string; docNumber: string; memo: string; isAdjusting: boolean;
  lines: { accountId: string; debit: number | null; credit: number | null; description: string; contactId: string | null }[];
  /** why some of it can't change (reconciled, or from a bank line), or null */
  lockedReason: string | null;
  /** reconciled: the date stays */
  dateLocked: boolean;
};

/** S35: debits on the left, credits on the right; Save only when they match */
export function JournalForm({ accounts, contacts, today, savedNumber, initial }: { accounts: ComboOption[]; contacts: ComboOption[]; today: string; savedNumber: string | null; initial?: JournalInitial }) {
  const ini = initial;
  const [txnDate, setTxnDate] = React.useState<string | null>(ini?.txnDate ?? today);
  const [docNumber, setDocNumber] = React.useState(ini?.docNumber ?? "");
  const [lines, setLines] = React.useState<Line[]>(() => (ini ? [...ini.lines.map((l) => ({ ...l, key: ++k })), blank()] : [blank(), blank(), blank(), blank()]));
  const [memo, setMemo] = React.useState(ini?.memo ?? "");
  const [adjusting, setAdjusting] = React.useState(ini?.isAdjusting ?? false);
  const [needsPassword, setNeedsPassword] = React.useState(false);
  const [closingPassword, setClosingPassword] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();

  const debits = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credits = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  const diff = debits - credits;
  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  /** a new line starts with whatever would balance the entry, which is what people want 9 times in 10 */
  function chooseAccount(key: number, accountId: string) {
    setLines((ls) => ls.map((l) => {
      if (l.key !== key) return l;
      const fresh = l.debit == null && l.credit == null;
      if (!fresh || diff === 0) return { ...l, accountId };
      return { ...l, accountId, debit: diff < 0 ? -diff : null, credit: diff > 0 ? diff : null };
    }));
  }

  function submit(then: "view" | "new") {
    setError(null);
    if (!txnDate) return setError({ message: "Enter the date", field: "txnDate" });
    const input = {
      txnDate, docNumber, memo, isAdjusting: adjusting,
      lines: lines.map((l) => ({ accountId: l.accountId, debitCents: l.debit ?? 0, creditCents: l.credit ?? 0, description: l.description, contactId: l.contactId })),
    };
    const pw = needsPassword ? closingPassword : null;
    start(async () => {
      const r = ini ? await saveJournalEdit(ini.id, input, pw, ini.version) : await saveJournalEntry(input, then, pw);
      if (r && !r.ok) {
        if (r.field === "closingPassword") setNeedsPassword(true);
        setError({ message: r.message, field: r.field });
      }
    });
  }

  const lineError = (i: number, f: string) => error?.field === `lines.${i}.${f}`;
  const fieldError = (f: string) => (error?.field === f ? error.message : undefined);

  return (
    <div className="flex min-h-[calc(100dvh-var(--ds-size-topbar))] flex-col">
      <FormShell
        title="Journal entry"
        meta={ini ? (ini.docNumber ? `No. ${ini.docNumber}` : "Editing") : undefined}
        balance={<><span className="text-xs text-muted">Difference</span><div className="num text-xl font-bold" aria-live="polite">{diff === 0 ? "Balanced" : formatMoney(Math.abs(diff))}</div></>}
        banner={
          <>
            {savedNumber && <Banner tone="success" title={`Journal entry ${savedNumber} saved`}>Start the next one below.</Banner>}
            {error && (!error.field || error.field.startsWith("lines")) && <Banner tone="danger" title="This entry wasn't saved">{error.message}</Banner>}
            {ini?.lockedReason && !error && <Banner tone="info" title="Part of this entry is fixed">{ini.lockedReason}</Banner>}
          </>
        }
        footerLeft={<Link href={ini ? `/accounting/journal-entries/${ini.id}` : "/accounting/accounts"} className={buttonStyles({ variant: "secondary" })}>Cancel</Link>}
        footerRight={<>
          {!ini && <Button variant="secondary" onClick={() => submit("new")} disabled={pending}>Save and new</Button>}
          <Button onClick={() => submit("view")} loading={pending}>{ini ? "Save changes" : "Save"}</Button>
        </>}
      >
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Date" required error={fieldError("txnDate")}><DatePicker value={txnDate} onChange={setTxnDate} disabled={ini?.dateLocked} /></Field>
            <Field label="Entry number" help={ini ? "Leave blank to keep its number." : "Leave blank for the next number."} error={fieldError("docNumber")}>
              <Input value={docNumber} onChange={(e) => setDocNumber(e.target.value)} maxLength={21} className="num" autoComplete="off" />
            </Field>
            {needsPassword && (
              <Field label="Closing password" error={fieldError("closingPassword")}>
                <Input type="password" autoComplete="off" value={closingPassword} onChange={(e) => setClosingPassword(e.target.value)} />
              </Field>
            )}
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <Table stack density="compact" className="md:min-w-[48rem]">
              <caption className="sr-only">Journal lines</caption>
              <THead><tr><Th className="w-8">#</Th><Th>Account</Th><Th numeric>Debit</Th><Th numeric>Credit</Th><Th>Description</Th><Th>Name</Th><Th><span className="sr-only">Remove</span></Th></tr></THead>
              <TBody>
                {lines.map((l, i) => (
                  <Tr key={l.key} className="max-md:grid-cols-[1.5rem_1fr_1fr_2.25rem]">
                    <Td className="num text-muted">{i + 1}</Td>
                    <Td className="min-w-48 max-md:col-span-2" aria-invalid={lineError(i, "accountId") || undefined}>
                      <Combobox label={`Line ${i + 1} account`} options={accounts} value={l.accountId} onChange={(v) => chooseAccount(l.key, v)} placeholder="Choose an account" />
                    </Td>
                    <Td data-label="Debit" className="w-36 max-md:col-start-2 max-md:row-start-2"><MoneyInput aria-label={`Line ${i + 1} debit`} aria-invalid={lineError(i, "debitCents") || undefined} value={l.debit} onValueChange={(c) => update(l.key, { debit: c, credit: c ? null : l.credit })} /></Td>
                    <Td data-label="Credit" className="w-36 max-md:col-span-2 max-md:row-start-2"><MoneyInput aria-label={`Line ${i + 1} credit`} value={l.credit} onValueChange={(c) => update(l.key, { credit: c, debit: c ? null : l.debit })} /></Td>
                    <Td data-label="Description" className="max-md:col-span-3 max-md:col-start-2"><Input aria-label={`Line ${i + 1} description`} value={l.description} onChange={(e) => update(l.key, { description: e.target.value })} maxLength={1000} /></Td>
                    <Td data-label="Name" className="min-w-40 max-md:col-span-3 max-md:col-start-2" aria-invalid={lineError(i, "contactId") || undefined}>
                      <Combobox label={`Line ${i + 1} name`} options={contacts} value={l.contactId} onChange={(v) => update(l.key, { contactId: v })} placeholder="Optional" />
                    </Td>
                    <Td className="max-md:col-start-4 max-md:row-start-1"><IconButton label={`Remove line ${i + 1}`} icon={<Trash2 />} onClick={() => setLines((ls) => (ls.length > 2 ? ls.filter((x) => x.key !== l.key) : ls.map((x) => (x.key === l.key ? blank() : x))))} /></Td>
                  </Tr>
                ))}
              </TBody>
              <TFoot>
                <tr className="max-md:grid-cols-2"><Td className="max-md:hidden" /><Td className="max-md:hidden">Total</Td><Td numeric data-label="Total debits"><Amount cents={debits} /></Td><Td numeric data-label="Total credits"><Amount cents={credits} /></Td><Td colSpan={3} className={cn("max-md:col-span-2 max-md:text-right", diff ? "text-danger" : "text-muted")}>{diff ? `Off by ${formatMoney(Math.abs(diff))}` : "Debits equal credits"}</Td></tr>
              </TFoot>
            </Table>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setLines((ls) => [...ls, blank(), blank()])}><Plus aria-hidden className="size-4" />Add lines</Button>
            {!ini && <Button variant="ghost" onClick={() => setLines([blank(), blank(), blank(), blank()])}>Clear all lines</Button>}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={adjusting} onCheckedChange={(c) => setAdjusting(c === true)} />
            Adjusting entry (a year-end or period-end correction; reports can show these separately)
          </label>
          <Field label="Memo" className="max-w-xl">
            <Textarea value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={4000} rows={2} />
          </Field>
        </div>
      </FormShell>
    </div>
  );
}
