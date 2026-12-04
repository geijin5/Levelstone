"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Amount, Banner, Button, Checkbox, ConfirmDialog, DatePicker, Dialog, DialogContent, DifferenceWidget, Field, Input, MoneyInput, buttonStyles, cn, formatDate, formatMoney,
} from "@/components/ui";
import { TYPE_LABEL, txnHref } from "@/lib/util/txn-labels";
import type { Workspace } from "@/lib/services/reconcile";
import { discardAction, editStatementAction, finishAction, tickAction } from "../actions";

type Tab = "out" | "in" | "all";

export function WorkspaceView({ w }: { w: Workspace }) {
  const router = useRouter();
  const card = w.account_type === "credit_card";
  const [ticked, setTicked] = React.useState<Set<string>>(() => new Set(w.lines.filter((l) => l.cleared).map((l) => l.id)));
  const [tab, setTab] = React.useState<Tab>("all");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(0);
  const [editing, setEditing] = React.useState(false);
  const [finishing, setFinishing] = React.useState(false);
  const [discarding, setDiscarding] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [needPw, setNeedPw] = React.useState(false);
  const [pw, setPw] = React.useState("");

  const holder = (c: number) => (card ? -c : c);
  const clearedSum = w.lines.filter((l) => ticked.has(l.id)).reduce((s, l) => s + l.cents, 0);
  const clearedBalance = w.beginning_cents + clearedSum;
  const difference = w.ending_cents - clearedBalance;
  const tickedIn = w.lines.filter((l) => ticked.has(l.id) && !l.out).reduce((s, l) => s + Math.abs(holder(l.cents)), 0);
  const tickedOut = w.lines.filter((l) => ticked.has(l.id) && l.out).reduce((s, l) => s + Math.abs(holder(l.cents)), 0);
  const shown = w.lines.filter((l) => tab === "all" || (tab === "out") === l.out);
  const allShownOn = shown.length > 0 && shown.every((l) => ticked.has(l.id));
  const someShownOn = shown.some((l) => ticked.has(l.id));

  /** tick in the page at once; save in the background; put it back if the save fails */
  const tick = async (ids: string[], on: boolean) => {
    if (!ids.length) return;
    const before = ticked;
    setTicked((s) => { const n = new Set(s); for (const id of ids) { if (on) n.add(id); else n.delete(id); } return n; });
    setError(null);
    setPending((p) => p + 1);
    const r = await tickAction(w.id, ids, on);
    setPending((p) => p - 1);
    if (!r.ok) { setTicked(before); setError(r.message); }
  };

  const finish = async (adjust: boolean) => {
    setBusy(true);
    setError(null);
    const r = await finishAction(w.id, adjust, needPw ? pw : null);
    setBusy(false);
    if (r && !r.ok) {
      if (r.field === "closingPassword") setNeedPw(true);
      setError(r.message);
      if (r.field !== "closingPassword") setFinishing(false);
    }
  };

  const outLabel = card ? "Charges" : "Payments";
  const inLabel = card ? "Payments and credits" : "Deposits";
  const tabBtn = (t: Tab, label: string, n: number) => (
    <button type="button" aria-pressed={tab === t} onClick={() => setTab(t)}
      className={cn("border-b-2 px-1 pb-2 text-sm font-semibold", tab === t ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg")}>
      {label} <span className="num text-xs text-muted">{n}</span>
    </button>
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <DifferenceWidget statementCents={w.ending_cents} clearedCents={clearedBalance} />
        <dl className="flex flex-wrap gap-x-8 gap-y-1 text-sm">
          <div className="flex gap-2"><dt className="text-muted">Beginning balance</dt><dd><Amount cents={w.beginning_cents} /></dd></div>
          <div className="flex gap-2"><dt className="text-muted">{outLabel} ticked</dt><dd><Amount cents={tickedOut} /></dd></div>
          <div className="flex gap-2"><dt className="text-muted">{inLabel} ticked</dt><dd><Amount cents={tickedIn} /></dd></div>
          <div className="flex gap-2">
            <dt className="sr-only">Statement</dt>
            <dd><button type="button" className="text-accent underline-offset-2 hover:underline" onClick={() => setEditing(true)}>Edit statement info</button></dd>
          </div>
        </dl>
        <p role="status" className="sr-only">{pending ? "Saving" : "Saved"}</p>
      </div>

      {error && <Banner tone="danger" title="That didn’t work">{error}</Banner>}

      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border">
        <div role="group" aria-label="Which lines" className="flex gap-6">
          {tabBtn("out", outLabel, w.lines.filter((l) => l.out).length)}
          {tabBtn("in", inLabel, w.lines.filter((l) => !l.out).length)}
          {tabBtn("all", "All", w.lines.length)}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted">
          {w.lines.length === 0 ? `Nothing in your books for ${w.account} up to ${formatDate(w.statement_end_date)} is waiting to be reconciled.` : "Nothing on this tab."}
        </p>
      ) : (
        <div className="rounded-lg border border-border">
          <div className="flex items-center gap-3 border-b border-border bg-surface px-3 py-2">
            <Checkbox label={allShownOn ? "Untick all shown" : "Tick all shown"} checked={allShownOn ? true : someShownOn ? "indeterminate" : false}
              onCheckedChange={(v) => tick(shown.filter((l) => ticked.has(l.id) !== (v === true)).map((l) => l.id), v === true)} />
            <span className="ml-auto hidden text-xs font-semibold text-muted md:inline">Amount</span>
          </div>
          <ul aria-label="Statement lines">
            {shown.map((l) => {
              const on = ticked.has(l.id);
              const name = `${TYPE_LABEL[l.txn_type] ?? l.txn_type}${l.doc_number ? ` ${l.doc_number}` : ""}`;
              const amt = Math.abs(holder(l.cents));
              return (
                <li key={l.id} className={cn("grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b border-border px-3 py-2.5 last:border-b-0 md:grid-cols-[1.5rem_6.5rem_10rem_minmax(0,1fr)_8rem]", on && "bg-accent-subtle")}>
                  <Checkbox hideLabel label={`${name}, ${formatDate(l.txn_date)}, ${l.out ? "out" : "in"} ${formatMoney(amt)}`} checked={on} onCheckedChange={(v) => tick([l.id], v === true)} className="row-span-2 md:row-span-1" />
                  <span className="num text-sm md:order-none">{formatDate(l.txn_date)}</span>
                  <span className={cn("num text-right text-sm md:order-last", !l.out && "text-success")}>{l.out ? "−" : "+"}<Amount cents={amt} /></span>
                  <Link href={txnHref(l.txn_type, l.id)} className="col-start-2 truncate text-sm text-accent underline-offset-2 hover:underline md:col-start-auto">{name}</Link>
                  <span className="col-span-2 col-start-2 truncate text-xs text-muted md:col-span-1 md:col-start-auto md:text-sm">{[l.contact, l.memo].filter(Boolean).join(" · ") || "—"}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-bg px-4 py-3 lg:-mx-8 lg:px-8">
        <Button onClick={() => (difference === 0 ? finish(false) : setFinishing(true))} loading={busy && !finishing} disabled={pending > 0}>Finish now</Button>
        <Link href="/reconcile" className={buttonStyles({ variant: "secondary" })}>Save for later</Link>
        <Button variant="ghost" onClick={() => setDiscarding(true)}>Discard</Button>
        <span className={cn("ml-auto text-sm", difference === 0 ? "text-success" : "text-muted")}>{difference === 0 ? "Balanced" : `Difference ${formatMoney(difference)}`}</span>
      </div>

      <Dialog open={finishing} onOpenChange={(o) => { if (!busy) setFinishing(o); }}>
        <DialogContent title="The difference isn’t zero" description={`Your ticked lines are ${formatMoney(Math.abs(difference))} ${difference > 0 ? "less" : "more"} than the statement.`}>
          <div className="flex flex-col gap-3 text-sm">
            <p>Usually a line is missing from your books, entered twice, or entered with the wrong amount. Check the statement once more if you can.</p>
            <p>To finish anyway, an adjusting entry for {formatMoney(Math.abs(difference))} is added on {formatDate(w.statement_end_date)}, against the “Reconciliation differences” account. You can look into it later.</p>
            {needPw && (
              <Field label="Closing password" help="The statement date is in a closed period" className="max-w-xs">
                <Input type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} />
              </Field>
            )}
            {error && needPw && <p className="text-danger">{error}</p>}
            <div className="flex flex-wrap gap-3 pt-2">
              <Button onClick={() => finish(true)} loading={busy}>Add adjustment and finish</Button>
              <Button variant="secondary" onClick={() => setFinishing(false)} disabled={busy}>Keep ticking</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <EditStatement open={editing} onOpenChange={setEditing} id={w.id} endDate={w.statement_end_date} ending={w.ending_cents} card={card} onSaved={() => { setEditing(false); router.refresh(); }} />

      <ConfirmDialog open={discarding} onOpenChange={setDiscarding} title="Discard this reconciliation?"
        body="The lines you ticked here are unticked, and the statement info is forgotten. Nothing in your books changes." confirmLabel="Discard" destructive
        onConfirm={() => discardAction(w.id).then((r) => { if (r && !r.ok) setError(r.message); })} />
    </div>
  );
}

function EditStatement({ open, onOpenChange, id, endDate, ending, card, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; id: string; endDate: string; ending: number; card: boolean; onSaved: () => void }) {
  const [date, setDate] = React.useState<string | null>(endDate);
  const [cents, setCents] = React.useState<number | null>(ending);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const save = async () => {
    if (!date) return setError({ message: "Enter the statement's ending date", field: "statementEndDate" });
    setBusy(true);
    const r = await editStatementAction(id, { statementEndDate: date, endingBalanceCents: cents });
    setBusy(false);
    if (!r.ok) return setError({ message: r.message, field: r.field });
    onSaved();
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Statement info" description="Fix the date or balance if you mistyped them. Your ticks are kept.">
        <div className="flex flex-col gap-4">
          <Field label="Statement ending date" error={error?.field === "statementEndDate" ? error.message : undefined}><DatePicker value={date} onChange={setDate} /></Field>
          <Field label={card ? "Ending balance owed" : "Ending balance"} error={error?.field === "endingBalanceCents" ? error.message : undefined}><MoneyInput value={cents} onValueChange={setCents} allowNegative /></Field>
          {error && !error.field && <p className="text-sm text-danger">{error.message}</p>}
          <div className="flex gap-3"><Button onClick={save} loading={busy}>Save</Button><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
