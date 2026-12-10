"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Copy, Link2, Plus, Sparkles, Trash2 } from "lucide-react";
import { Amount, Banner, Button, Checkbox, Combobox, Field, IconButton, Input, MoneyInput, cn, formatDate, formatMoney, useToast } from "@/components/ui";
import { TYPE_LABEL, txnHref } from "@/lib/util/txn-labels";
import type { FeedRow, FeedTab, Suggestion } from "@/lib/services/banking";
import { acceptAction, addLineAction, excludeAction, matchLineAction, matchOptionsAction, restoreAction, undoAction, type MatchChoices } from "./actions";

type Cat = { value: string; label: string; hint?: string; transfer: boolean };
type Payee = { value: string; label: string; group: string };
type Props = { rows: FeedRow[]; tab: FeedTab; canWrite: boolean; isCard: boolean; categories: Cat[]; payees: Payee[]; capped: boolean };

/** what the suggestion says, in a few words */
function suggestionText(s: Suggestion | null, categories: Cat[]): { icon: React.ReactNode; text: string; action: string } | null {
  if (!s) return null;
  const name = (id: string) => categories.find((c) => c.value === id)?.label ?? "a deleted account";
  switch (s.kind) {
    case "rule": return { icon: <Sparkles aria-hidden className="size-3.5" />, text: s.action === "exclude" ? `Exclude (rule: ${s.ruleName})` : `${s.splits.length > 1 ? "Split" : name(s.splits[0]?.accountId)} (rule: ${s.ruleName})`, action: s.action === "exclude" ? "Exclude" : "Add" };
    case "match": return { icon: <Link2 aria-hidden className="size-3.5" />, text: `Matches ${s.label}`, action: "Match" };
    case "open_doc": return { icon: <Link2 aria-hidden className="size-3.5" />, text: `Pays ${s.label}`, action: "Match" };
    case "transfer": return { icon: <ArrowLeftRight aria-hidden className="size-3.5" />, text: s.label, action: "Add" };
    case "categorize": return { icon: <Sparkles aria-hidden className="size-3.5" />, text: `${s.label} (like last time)`, action: "Add" };
    case "duplicate": return { icon: <Copy aria-hidden className="size-3.5" />, text: `Possible duplicate of ${s.label}`, action: "Review" };
  }
}

export function FeedList({ rows, tab, canWrite, isCard, categories, payees, capped }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [open, setOpen] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const selectable = canWrite && tab !== "categorized";
  const allOn = selected.size > 0 && selected.size === rows.length;
  const toggle = (id: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  const batch = async (kind: "accept" | "exclude" | "restore") => {
    const ids = [...selected];
    setBusy(kind);
    setError(null);
    const r = kind === "accept" ? await acceptAction(ids) : kind === "exclude" ? await excludeAction(ids) : await restoreAction(ids);
    setBusy(null);
    if (!r.ok) return setError(r.message);
    setSelected(new Set());
    if (kind === "accept") {
      const d = r.data as { done: number; skipped: number; failed: number; firstError: string | null };
      toast({ title: `${d.done} ${d.done === 1 ? "line" : "lines"} filed`, description: [d.skipped ? `${d.skipped} had no suggestion to accept.` : "", d.failed ? `${d.failed} couldn't be filed: ${d.firstError}` : ""].filter(Boolean).join(" ") || undefined, tone: d.failed ? "warning" : "success" });
    } else {
      const n = (r.data as { n: number }).n;
      toast({ title: `${n} ${n === 1 ? "line" : "lines"} ${kind === "exclude" ? "excluded" : "back in For review"}` });
    }
    router.refresh();
  };

  const single = async (id: string, kind: "undo" | "restore" | "exclude") => {
    setBusy(id);
    setError(null);
    const r = kind === "undo" ? await undoAction(id) : kind === "restore" ? await restoreAction([id]) : await excludeAction([id]);
    setBusy(null);
    if (!r.ok) return setError(r.message);
    toast({ title: kind === "undo" ? "Back in For review" : kind === "restore" ? "Back in For review" : "Excluded" });
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-3">
      {selectable && (
        <div className="flex min-h-control-md flex-wrap items-center gap-3">
          <Checkbox label={selected.size ? `${selected.size} selected` : "Select all"} checked={allOn ? true : selected.size ? "indeterminate" : false}
            onCheckedChange={(v) => setSelected(v === true ? new Set(rows.map((r) => r.id)) : new Set())} />
          {selected.size > 0 && tab === "for_review" && (
            <>
              <Button size="sm" onClick={() => batch("accept")} loading={busy === "accept"} disabled={!!busy}>Accept suggestions</Button>
              <Button size="sm" variant="secondary" onClick={() => batch("exclude")} loading={busy === "exclude"} disabled={!!busy}>Exclude</Button>
            </>
          )}
          {selected.size > 0 && tab === "excluded" && <Button size="sm" variant="secondary" onClick={() => batch("restore")} loading={busy === "restore"} disabled={!!busy}>Put back in For review</Button>}
        </div>
      )}
      {error && <Banner tone="danger" title="That didn't work">{error}</Banner>}

      <div className="rounded-lg border border-border">
        <div aria-hidden className="hidden grid-cols-[2rem_6.5rem_minmax(0,1fr)_minmax(0,1fr)_7rem_7rem_8rem] gap-3 border-b border-border bg-surface px-3 py-2 text-xs font-semibold text-muted md:grid">
          <span /><span>Date</span><span>Description</span><span>{tab === "categorized" ? "Filed as" : tab === "for_review" ? "Suggested" : ""}</span>
          <span className="text-right">{isCard ? "Charge" : "Spent"}</span><span className="text-right">{isCard ? "Payment" : "Received"}</span><span />
        </div>
        <ul aria-label={tab === "for_review" ? "Lines to review" : tab === "categorized" ? "Categorized lines" : "Excluded lines"}>
          {rows.map((r) => {
            const sug = tab === "for_review" ? suggestionText(r.suggestion, categories) : null;
            const isOpen = open === r.id;
            const label = `${r.description}, ${formatDate(r.posted_date)}, ${r.amount_cents < 0 ? "out" : "in"} ${formatMoney(Math.abs(r.amount_cents))}`;
            return (
              <li key={r.id} className={cn("border-b border-border last:border-b-0", isOpen && "bg-surface")}>
                <div className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-3 [grid-template-areas:'chk_desc_amt'_'chk_date_act'_'chk_sug_sug'] md:grid-cols-[2rem_6.5rem_minmax(0,1fr)_minmax(0,1fr)_7rem_7rem_8rem] md:[grid-template-areas:'chk_date_desc_sug_out_in_act']">
                  <span className="self-start pt-0.5 [grid-area:chk] md:self-center">
                    {selectable && <Checkbox label={`Select ${label}`} hideLabel checked={selected.has(r.id)} onCheckedChange={(v) => toggle(r.id, v === true)} />}
                  </span>
                  <span className="num text-xs text-muted [grid-area:date] md:text-sm md:text-fg">{formatDate(r.posted_date)}</span>
                  <span className="min-w-0 self-start [grid-area:desc] md:self-center">
                    <span className="block font-semibold wrap-anywhere md:font-normal">{r.description}</span>
                    {(r.bank_memo || (r.payee_guess && tab === "for_review")) && <span className="block truncate text-xs text-muted">{r.bank_memo ?? r.payee_guess}</span>}
                  </span>
                  <span className="min-w-0 text-sm empty:hidden [grid-area:sug]">
                    {sug && <span className="inline-flex max-w-full items-center gap-1 rounded-pill bg-accent-subtle px-2 py-0.5 text-xs text-accent"><span className="shrink-0">{sug.icon}</span><span className="truncate">{sug.text}</span></span>}
                    {tab === "for_review" && !sug && <span className="text-xs text-muted">Not categorized</span>}
                    {tab === "categorized" && <Filed r={r} />}
                  </span>
                  <span className="num hidden text-right [grid-area:out] md:block">{r.amount_cents < 0 ? <Amount cents={-r.amount_cents} /> : ""}</span>
                  <span className="num hidden text-right [grid-area:in] md:block">{r.amount_cents > 0 ? <Amount cents={r.amount_cents} /> : ""}</span>
                  <span className={cn("num self-start text-right font-semibold [grid-area:amt] md:hidden", r.amount_cents > 0 && "text-success")}>{r.amount_cents > 0 ? "+" : ""}<Amount cents={Math.abs(r.amount_cents)} /></span>
                  <span className="flex justify-end [grid-area:act]">
                    {canWrite && tab === "for_review" && (
                      <Button size="sm" variant={isOpen ? "ghost" : sug ? "primary" : "secondary"} aria-expanded={isOpen} aria-controls={`edit-${r.id}`} aria-label={`${isOpen ? "Close" : sug ? sug.action : "Review"}: ${label}`} onClick={() => setOpen(isOpen ? null : r.id)}>
                        {isOpen ? "Close" : sug ? sug.action : "Review"}
                      </Button>
                    )}
                    {canWrite && tab === "categorized" && <Button size="sm" variant="secondary" loading={busy === r.id} disabled={!!busy} aria-label={`Undo: ${label}`} onClick={() => single(r.id, "undo")}>Undo</Button>}
                    {canWrite && tab === "excluded" && <Button size="sm" variant="secondary" loading={busy === r.id} disabled={!!busy} aria-label={`Restore: ${label}`} onClick={() => single(r.id, "restore")}>Restore</Button>}
                  </span>
                </div>
                {isOpen && (
                  <div id={`edit-${r.id}`} className="border-t border-border px-3 py-4 md:pl-14">
                    <LineEditor row={r} isCard={isCard} categories={categories} payees={payees} onDone={(msg) => { setOpen(null); toast({ title: msg }); router.refresh(); }} onExclude={() => single(r.id, "exclude")} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {capped && <p className="text-xs text-muted">Showing the 300 most recent. Search to find older lines.</p>}
    </div>
  );
}

function Filed({ r }: { r: FeedRow }) {
  if (r.matched.length > 1) {
    return <span className="text-xs">Matched to {r.matched.map((m, i) => <React.Fragment key={m.id}>{i ? ", " : ""}<Link href={txnHref(m.txn_type, m.id)} className="text-accent underline-offset-2 hover:underline">{TYPE_LABEL[m.txn_type]}{m.doc_number ? ` ${m.doc_number}` : ""}</Link></React.Fragment>)}</span>;
  }
  if (!r.txn_id || !r.txn_type) return <span className="text-xs text-muted">—</span>;
  const verb = r.resolution === "matched" ? "Matched to" : r.resolution === "created_payment" ? "Recorded" : "Added as";
  return (
    <span className="block text-xs">
      {verb} <Link href={txnHref(r.txn_type, r.txn_id)} className="text-accent underline-offset-2 hover:underline">{TYPE_LABEL[r.txn_type]}{r.txn_doc ? ` ${r.txn_doc}` : ""}</Link>
      {r.txn_category && r.txn_type !== "transfer" && <span className="text-muted"> · {r.txn_category}</span>}
      {r.txn_contact && <span className="text-muted"> · {r.txn_contact}</span>}
      {r.rule_name && <span className="text-muted"> · rule: {r.rule_name}</span>}
    </span>
  );
}

type Split = { key: number; accountId: string | null; cents: number | null };

function LineEditor({ row, isCard, categories, payees, onDone, onExclude }: { row: FeedRow; isCard: boolean; categories: Cat[]; payees: Payee[]; onDone: (msg: string) => void; onExclude: () => void }) {
  const total = Math.abs(row.amount_cents);
  const s = row.suggestion;
  const [mode, setMode] = React.useState<"add" | "match">(s?.kind === "match" || s?.kind === "open_doc" ? "match" : "add");
  const initial: Split[] =
    s?.kind === "rule" && s.action === "categorize" ? s.splits.map((x, i) => ({ key: i, accountId: x.accountId, cents: x.amountCents }))
    : s?.kind === "transfer" || s?.kind === "categorize" ? [{ key: 0, accountId: s.accountId, cents: total }]
    : [{ key: 0, accountId: null, cents: total }];
  const [splits, setSplits] = React.useState<Split[]>(initial);
  const [payee, setPayee] = React.useState<string | null>((s?.kind === "rule" || s?.kind === "categorize") ? s.contactId : null);
  const [memo, setMemo] = React.useState(s?.kind === "rule" ? s.memo ?? "" : "");
  const [choices, setChoices] = React.useState<MatchChoices | null>(null);
  const [picked, setPicked] = React.useState<Set<string>>(new Set(s?.kind === "match" ? s.transactionIds : []));
  const [doc, setDoc] = React.useState<string | null>(s?.kind === "open_doc" ? s.docId : null);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [needPw, setNeedPw] = React.useState(false);
  const [pw, setPw] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const nextKey = React.useRef(initial.length);
  const out = row.amount_cents < 0;

  React.useEffect(() => {
    if (mode !== "match" || choices) return;
    let live = true;
    matchOptionsAction(row.id).then((r) => {
      if (!live) return;
      if (r.ok) setChoices(r.data!);
      else setError({ message: r.message });
    });
    return () => { live = false; };
  }, [mode, choices, row.id]);

  const assigned = splits.reduce((a, x) => a + (x.cents ?? 0), 0);
  const isTransfer = splits.length === 1 && !!categories.find((c) => c.value === splits[0].accountId)?.transfer;
  const pickedSum = choices ? choices.transactions.filter((t) => picked.has(t.id)).reduce((a, t) => a + t.cents, 0) : 0;
  const upd = (key: number, p: Partial<Split>) => setSplits((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));

  const fail = (r: { message: string; field?: string }) => {
    if (r.field === "closingPassword") setNeedPw(true);
    setError(r);
  };

  const add = async () => {
    setError(null);
    if (splits.some((x) => !x.accountId)) return setError({ message: "Choose a category for every line", field: "splits" });
    if (assigned !== total) return setError({ message: `The lines add up to ${formatMoney(assigned)}. They need to add up to ${formatMoney(total)}.`, field: "splits" });
    setBusy(true);
    const r = await addLineAction(row.id, { contactId: isTransfer ? null : payee, memo: memo || null, splits: splits.map((x) => ({ accountId: x.accountId!, amountCents: x.cents! })) }, needPw ? pw : null);
    setBusy(false);
    if (!r.ok) return fail(r);
    onDone(isTransfer ? "Transfer recorded" : out ? (isCard ? "Card charge added" : "Expense added") : isCard ? "Card credit added" : "Deposit added");
  };

  const match = async () => {
    setError(null);
    if (!doc && picked.size === 0) return setError({ message: "Choose what this line matches" });
    setBusy(true);
    const r = await matchLineAction(row.id, doc ? { openDocId: doc } : { transactionIds: [...picked] }, needPw ? pw : null);
    setBusy(false);
    if (!r.ok) return fail(r);
    onDone(doc ? "Payment recorded and matched" : "Matched");
  };

  const tabBtn = (m: "add" | "match", label: string) => (
    <button type="button" aria-pressed={mode === m} onClick={() => { setMode(m); setError(null); }}
      className="rounded-md px-3 py-1.5 text-sm font-semibold text-muted hover:text-fg aria-pressed:bg-bg aria-pressed:text-fg aria-pressed:shadow-sm">{label}</button>
  );

  return (
    <div className="flex flex-col gap-4">
      {s?.kind === "duplicate" && (
        <Banner tone="warning" title="This looks like money already in this account">
          It matches {s.label}. If it’s the same money, exclude this copy. If it really happened twice, add it as usual.
        </Banner>
      )}
      <div role="group" aria-label="How to file this line" className="inline-flex w-fit gap-1 rounded-md bg-surface-sunken p-1">
        {tabBtn("add", out ? (isCard ? "Add as a charge" : "Add as an expense") : isCard ? "Add as a credit" : "Add as a deposit")}
        {tabBtn("match", "Find a match")}
      </div>

      {mode === "add" ? (
        <div className="flex flex-col gap-3">
          {!isTransfer && (
            <Field label={out ? "Payee (optional)" : "Received from (optional)"} className="max-w-sm">
              <Combobox label={out ? "Payee" : "Received from"} options={payees} value={payee} onChange={setPayee} placeholder="Choose" />
            </Field>
          )}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold">{splits.length > 1 ? "Split across categories" : "Category"}</legend>
            {splits.map((x, i) => (
              <div key={x.key} className={cn("grid items-center gap-2 sm:max-w-2xl", splits.length > 1 ? "grid-cols-[minmax(0,1fr)_7rem_2.5rem]" : "grid-cols-[minmax(0,1fr)_auto]")}>
                <Combobox label={`Category ${i + 1}`} options={categories} value={x.accountId} onChange={(v) => upd(x.key, { accountId: v })} placeholder="Choose a category" />
                {splits.length > 1 ? <MoneyInput aria-label={`Amount ${i + 1}`} value={x.cents} onValueChange={(c) => upd(x.key, { cents: c })} /> : <span className="num text-right text-sm"><Amount cents={total} /></span>}
                {splits.length > 1 && <IconButton label={`Remove category ${i + 1}`} icon={<Trash2 />} onClick={() => setSplits((ls) => ls.filter((l) => l.key !== x.key))} />}
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-3 sm:max-w-2xl">
              <Button size="sm" variant="ghost" onClick={() => setSplits((ls) => [...ls.map((l, i) => (ls.length === 1 && i === 0 ? { ...l, cents: total } : l)), { key: nextKey.current++, accountId: null, cents: Math.max(0, total - assigned) || null }])}>
                <Plus aria-hidden className="size-4" /> Split
              </Button>
              {splits.length > 1 && (
                <span className={cn("ml-auto text-sm", assigned === total ? "text-muted" : "font-semibold text-danger")} aria-live="polite">
                  {assigned === total ? "Adds up" : assigned < total ? `${formatMoney(total - assigned)} left to assign` : `${formatMoney(assigned - total)} too much`}
                </span>
              )}
            </div>
            {isTransfer && <p className="text-sm text-muted">This records a transfer {out ? "to" : "from"} {categories.find((c) => c.value === splits[0].accountId)?.label}. If that account’s statement has the other side, it’s filed too.</p>}
          </fieldset>
          <Field label="Memo (optional)" className="max-w-2xl"><Input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={4000} placeholder={row.description} /></Field>
        </div>
      ) : (
        <div className="flex flex-col gap-3" aria-busy={!choices}>
          {!choices ? (
            <p role="status" className="text-sm text-muted">Looking for transactions that match…</p>
          ) : choices.transactions.length === 0 && choices.openDocs.length === 0 ? (
            <p className="text-sm text-muted">Nothing in your books matches this line. Add it instead.</p>
          ) : (
            <>
              {choices.transactions.length > 0 && (
                <fieldset className="flex flex-col gap-1">
                  <legend className="mb-1 text-sm font-semibold">Already in your books (pick one, or several that add up)</legend>
                  {choices.transactions.map((t) => (
                    <label key={t.id} className="flex items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-bg">
                      <Checkbox hideLabel label={`${t.label} ${t.contact ?? ""} ${formatDate(t.date)}`} checked={picked.has(t.id)} onCheckedChange={(v) => { setDoc(null); setPicked((p) => { const n = new Set(p); if (v === true) n.add(t.id); else n.delete(t.id); return n; }); }} />
                      <span className="num w-24 shrink-0 text-muted">{formatDate(t.date)}</span>
                      <span className="min-w-0 flex-1 truncate">{t.label}{t.contact ? ` · ${t.contact}` : ""}</span>
                      <Amount cents={Math.abs(t.cents)} />
                    </label>
                  ))}
                  {picked.size > 0 && (
                    <p className={cn("text-sm", Math.abs(pickedSum) === total ? "text-muted" : "font-semibold text-danger")} aria-live="polite">
                      Selected: {formatMoney(Math.abs(pickedSum))} of {formatMoney(total)}
                    </p>
                  )}
                </fieldset>
              )}
              {choices.openDocs.length > 0 && (
                <fieldset className="flex flex-col gap-1">
                  <legend className="mb-1 text-sm font-semibold">{out ? "Open bills this pays" : "Open invoices this pays"}</legend>
                  {choices.openDocs.map((d) => (
                    <label key={d.id} className="flex items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-bg">
                      <input type="radio" name={`doc-${row.id}`} className="size-4 accent-accent" checked={doc === d.id} onChange={() => { setDoc(d.id); setPicked(new Set()); }} />
                      <span className="min-w-0 flex-1 truncate">{d.label} · {d.contact}{d.due ? ` · due ${formatDate(d.due)}` : ""}</span>
                      <span className="text-muted">open <Amount cents={d.cents} /></span>
                    </label>
                  ))}
                  {doc && <p className="text-sm text-muted">This records the {out ? "bill payment" : "customer payment"} for {formatMoney(total)} and matches it to this line.</p>}
                </fieldset>
              )}
            </>
          )}
        </div>
      )}

      {needPw && (
        <Field label="Closing password" help="This date is in a closed period" className="max-w-xs">
          <Input type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
      )}
      {error && <Banner tone="danger" title="Not filed">{error.message}</Banner>}
      <div className="flex flex-wrap gap-3">
        {mode === "add" ? <Button onClick={add} loading={busy}>{isTransfer ? "Record transfer" : "Add"}</Button> : <Button onClick={match} loading={busy} disabled={!choices || (!doc && picked.size === 0)}>Match</Button>}
        <Button variant="secondary" onClick={onExclude} disabled={busy}>Exclude</Button>
        <Link href={`/banking/rules/new?${new URLSearchParams({ text: row.description.slice(0, 200), direction: out ? "out" : "in", name: (row.payee_guess ?? row.description).slice(0, 100) })}`}
          className="ml-auto self-center text-sm font-semibold text-accent underline-offset-2 hover:underline">Make a rule</Link>
      </div>
    </div>
  );
}
