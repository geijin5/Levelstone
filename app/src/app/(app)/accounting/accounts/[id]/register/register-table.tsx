"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Amount, Banner, Button, EmptyState, Combobox, DatePicker, Field, Input, MoneyInput, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, formatDate, type ComboOption } from "@/components/ui";
import { saveRegisterRowAction } from "../../../actions";
import type { RowEdit } from "@/lib/services/register-edit";

export type RegisterRowView = {
  key: string; id: string; href: string; typeLabel: string; date: string; docNumber: string | null; contact: string | null; otherAccount: string | null;
  memo: string | null; increase: number; decrease: number; cleared: "cleared" | "reconciled" | null; balance: number;
};

type Draft = { date: string; refNo: string; payeeId: string | null; otherAccountId: string | null; memo: string; increase: number | null; decrease: number | null };

/**
 * S15 table. Rows that touch one other account (a one-category expense or deposit, a transfer, a
 * two-line journal entry) open an edit panel right in the register; the rest open their own form.
 * Bank and card registers can add a row: the account and column decide what it becomes.
 */
export function RegisterTable({
  accountId, accountName, debitNormal, rows, edits, inLabel, outLabel, openingRow, footLabel, footCents, canWrite, canAdd, accounts, payees, today, autoAdd, empty,
}: {
  accountId: string; accountName: string; debitNormal: boolean; rows: RegisterRowView[]; edits: Record<string, RowEdit>; inLabel: string; outLabel: string;
  openingRow: { label: string; cents: number } | null; footLabel: string; footCents: number; canWrite: boolean; canAdd: boolean;
  accounts: ComboOption[]; payees: ComboOption[]; today: string; autoAdd?: boolean;
  /** the empty state shown when there are no rows and nothing is being added */
  empty: { title: string; body: string };
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState<string | null>(autoAdd && canAdd ? "new" : null);
  const [said, setSaid] = React.useState("");
  const cols = 11;

  function done(message: string) {
    setOpen(null);
    setSaid(message);
    router.refresh();
  }

  const editor = (key: string, txnId: string | null, edit: RowEdit | null, href?: string) => (
    <tr key={`${key}-edit`} className="border-b border-border bg-surface">
      <td colSpan={cols} className="p-0">
        <RowEditor
          accountId={accountId} accountName={accountName} debitNormal={debitNormal} txnId={txnId} edit={edit} href={href} inLabel={inLabel} outLabel={outLabel}
          accounts={accounts} payees={payees} today={today}
          onCancel={() => setOpen(null)} onSaved={() => done(txnId ? "Row saved" : "Row added")}
        />
      </td>
    </tr>
  );

  return (
    <div className="flex flex-col gap-3">
      <p role="status" aria-live="polite" className="sr-only">{said}</p>
      {canAdd && open !== "new" && (
        <div><Button variant="secondary" onClick={() => { setSaid(""); setOpen("new"); }}>Add a row</Button></div>
      )}
      {rows.length === 0 && open !== "new" ? <EmptyState title={empty.title} body={empty.body} /> : (
      <div className="@container overflow-x-auto rounded-lg border border-border">
        <Table density="compact">
          <THead><tr>
            <Th>Date</Th><Th>Type</Th><Th>No.</Th><Th>Name</Th><Th className="max-md:hidden">Account</Th><Th className="max-xl:hidden">Memo</Th>
            <Th numeric>{inLabel}</Th><Th numeric>{outLabel}</Th><Th><abbr title="Cleared or reconciled">C/R</abbr></Th><Th numeric>Balance</Th>
            <Th><span className="sr-only">Edit</span></Th>
          </tr></THead>
          <TBody>
            {open === "new" && editor("new", null, null)}
            {openingRow && (
              <Tr><Td colSpan={9} className="text-muted">{openingRow.label}</Td><Td numeric><Amount cents={openingRow.cents} /></Td><Td /></Tr>
            )}
            {rows.map((r) => {
              const edit = edits[r.id];
              if (open === r.key && edit) return editor(r.key, r.id, edit, r.href);
              return (
                <Tr key={r.key}>
                  <Td className="num whitespace-nowrap">{formatDate(r.date)}</Td>
                  <Td><Link href={r.href} className="text-accent hover:underline">{r.typeLabel}</Link></Td>
                  <Td className="num text-muted">{r.docNumber}</Td>
                  <Td className="max-w-48 truncate">{r.contact}</Td>
                  <Td className="max-w-48 truncate text-muted max-md:hidden">{r.otherAccount}</Td>
                  <Td className="max-w-48 truncate text-muted max-xl:hidden">{r.memo}</Td>
                  <Td numeric>{r.increase ? <Amount cents={r.increase} /> : ""}</Td>
                  <Td numeric>{r.decrease ? <Amount cents={r.decrease} /> : ""}</Td>
                  <Td className="text-muted">{r.cleared === "reconciled" ? <abbr title="Reconciled">R</abbr> : r.cleared === "cleared" ? <abbr title="Cleared">C</abbr> : ""}</Td>
                  <Td numeric><Amount cents={r.balance} /></Td>
                  <Td className="whitespace-nowrap text-right">
                    {canWrite && edit ? (
                      <Button size="sm" variant="ghost" onClick={() => { setSaid(""); setOpen(r.key); }} aria-label={`Edit ${r.typeLabel.toLowerCase()} of ${formatDate(r.date)} here`}>Edit</Button>
                    ) : canWrite ? (
                      <Link href={r.href} className={buttonStyles({ size: "sm", variant: "ghost" })} aria-label={`Open ${r.typeLabel.toLowerCase()} of ${formatDate(r.date)}`}>Open</Link>
                    ) : null}
                  </Td>
                </Tr>
              );
            })}
          </TBody>
          <TFoot><tr><Td colSpan={9}>{footLabel}</Td><Td numeric><Amount cents={footCents} /></Td><Td /></tr></TFoot>
        </Table>
      </div>
      )}
    </div>
  );
}

function RowEditor({
  accountId, accountName, debitNormal, txnId, edit, href, inLabel, outLabel, accounts, payees, today, onCancel, onSaved,
}: {
  accountId: string; accountName: string; debitNormal: boolean; txnId: string | null; edit: RowEdit | null; href?: string; inLabel: string; outLabel: string;
  accounts: ComboOption[]; payees: ComboOption[]; today: string; onCancel: () => void; onSaved: () => void;
}) {
  // which register column the amount sits in: the increase column is the debit side of a debit-normal account
  const startIncrease = edit ? edit.debit === debitNormal : null;
  const [d, setD] = React.useState<Draft>({
    date: edit?.date ?? today,
    refNo: edit?.refNo ?? "",
    payeeId: edit?.payeeId ?? null,
    otherAccountId: edit?.otherAccountId ?? null,
    memo: edit?.memo ?? "",
    increase: edit && startIncrease ? edit.amountCents : null,
    decrease: edit && startIncrease === false ? edit.amountCents : null,
  });
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const first = React.useRef<HTMLDivElement>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  const needsPassword = error?.field === "closingPassword" || !!password;
  const payeeShown = !edit || edit.kind === "expense" || edit.kind === "money_in";
  const what = edit ? { expense: "Expense", money_in: "Money in", transfer: "Transfer", journal: "Journal entry" }[edit.kind] : "New row";

  React.useEffect(() => { first.current?.querySelector("input")?.focus(); }, []);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!d.otherAccountId) return setError({ message: "Choose an account", field: "otherAccountId" });
    if (d.increase && d.decrease) return setError({ message: "Enter the amount in one column, not both", field: "amount" });
    if (!d.increase && !d.decrease) return setError({ message: "Enter an amount", field: "amount" });
    start(async () => {
      const r = await saveRegisterRowAction(accountId, txnId, {
        date: d.date, refNo: d.refNo, payeeId: payeeShown ? d.payeeId : null, otherAccountId: d.otherAccountId!, memo: d.memo,
        increaseCents: d.increase, decreaseCents: d.decrease,
      }, password || null, edit?.version ?? null);
      if (r.ok) onSaved();
      else setError({ message: r.message, field: r.field });
    });
  }

  const known = ["date", "refNo", "payeeId", "otherAccountId", "amount", "closingPassword"];
  return (
    <form
      onSubmit={save}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}
      aria-label={txnId ? `Edit ${what.toLowerCase()} in ${accountName}` : `Add a row to ${accountName}`}
      noValidate
      className="sticky left-0 flex w-[100cqw] flex-col gap-3 p-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">{txnId ? `Edit ${what.toLowerCase()}` : "Add a row"}</h3>
        {!txnId && <p className="text-xs text-muted">To another bank or card account it’s a transfer. Otherwise it’s an expense or money in, by the column you fill.</p>}
      </div>
      {error && !known.some((k) => err(k)) && <Banner tone="danger" title="Not saved">{error.message}</Banner>}
      <div ref={first} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Field label="Date" error={err("date")}><DatePicker value={d.date} onChange={(v) => set("date", v ?? "")} /></Field>
        <Field label="No." error={err("refNo")}><Input value={d.refNo} onChange={(e) => set("refNo", e.target.value)} maxLength={21} autoComplete="off" disabled={edit?.kind === "transfer"} /></Field>
        {payeeShown && (
          <Field label="Name" help="Optional" error={err("payeeId")} className="lg:col-span-2">
            <Combobox label="Name" options={payees} value={d.payeeId} onChange={(v) => set("payeeId", v)} placeholder="No name" />
          </Field>
        )}
        <Field label="Account" required error={err("otherAccountId")} className={payeeShown ? "lg:col-span-2" : "lg:col-span-4"}>
          <Combobox label="Account" options={accounts} value={d.otherAccountId} onChange={(v) => set("otherAccountId", v)} placeholder="Choose an account" />
        </Field>
        <Field label="Memo" className="sm:col-span-2 lg:col-span-4"><Input value={d.memo} onChange={(e) => set("memo", e.target.value)} maxLength={4000} autoComplete="off" /></Field>
        <Field label={inLabel} error={err("amount")}>
          <MoneyInput value={d.increase} onValueChange={(v) => setD((x) => ({ ...x, increase: v, decrease: v ? null : x.decrease }))} placeholder="0.00" />
        </Field>
        <Field label={outLabel}>
          <MoneyInput value={d.decrease} onValueChange={(v) => setD((x) => ({ ...x, decrease: v, increase: v ? null : x.increase }))} placeholder="0.00" />
        </Field>
        {needsPassword && (
          <Field label="Closing password" error={err("closingPassword")} className="sm:col-span-2">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
          </Field>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" loading={pending}>Save</Button>
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>Cancel</Button>
        {href && <Link href={href} className="ml-auto text-sm text-accent hover:underline">Open the whole {what.toLowerCase()}</Link>}
      </div>
    </form>
  );
}
