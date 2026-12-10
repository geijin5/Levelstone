"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banner, Button, Checkbox, Field, Input, Select, cn, formatDate, formatMoney, useToast } from "@/components/ui";
import type { CleanLine, Duplicates, ImportFile, MovePreview, TransferPair } from "@/lib/services/bank-cleanup";
import { moveLinesAction, previewMoveAction, recordTransfersAction, removeDuplicatesAction } from "./actions";

type Fail = { message: string; field?: string };

/** the closing password, asked for only once an action says a line is in a closed period */
function useClosing() {
  const [need, setNeed] = React.useState(false);
  const [pw, setPw] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const fail = (r: Fail) => {
    if (r.field === "closingPassword") setNeed(true);
    setError(r.message);
  };
  const field = need ? (
    <Field label="Closing password" help="Some of these lines are in a closed period" className="max-w-xs">
      <Input type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} />
    </Field>
  ) : null;
  return { password: need ? pw : null, fail, error, clearError: () => setError(null), field };
}

function Section({ title, intro, children }: { title: string; intro: React.ReactNode; children: React.ReactNode }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div>
        <h2 id={id} className="text-lg font-semibold">{title}</h2>
        <p className="max-w-3xl text-sm text-muted">{intro}</p>
      </div>
      {children}
    </section>
  );
}

const signed = (c: number) => `${c < 0 ? "−" : "+"}${formatMoney(Math.abs(c))}`;

function LineText({ l, showAccount }: { l: CleanLine; showAccount?: boolean }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate">{l.description}</span>
      <span className="truncate text-xs text-muted">
        {formatDate(l.posted_date)} · {showAccount ? `${l.account_name} · ` : ""}{l.source} · {l.filed_as ? `now: ${l.filed_as}` : "waiting for review"}
      </span>
    </span>
  );
}

function Row({ checked, onChange, label, children, cents }: { checked: boolean; onChange: (v: boolean) => void; label: string; children: React.ReactNode; cents: number }) {
  return (
    <li className="flex items-center gap-3 border-b border-border px-3 py-2 text-sm last:border-b-0">
      <Checkbox hideLabel label={label} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <span className="min-w-0 flex-1">{children}</span>
      <span className={cn("num shrink-0 text-right", cents > 0 && "text-success")}>{signed(cents)}</span>
    </li>
  );
}

function useSelection(initial: string[]) {
  const [sel, setSel] = React.useState<Set<string>>(new Set(initial));
  const set = (id: string, on: boolean) => setSel((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const all = (ids: string[], on: boolean) => setSel((s) => { const n = new Set(s); for (const id of ids) if (on) n.add(id); else n.delete(id); return n; });
  return { sel, set, all, clear: () => setSel(new Set()) };
}

function GroupHeader({ title, ids, sel, all }: { title: string; ids: string[]; sel: Set<string>; all: (ids: string[], on: boolean) => void }) {
  const n = ids.filter((id) => sel.has(id)).length;
  return (
    <li className="flex items-center gap-3 border-b border-border bg-surface px-3 py-2 text-xs font-semibold text-muted">
      <Checkbox hideLabel label={`Select all: ${title}`} checked={n === ids.length && n > 0 ? true : n ? "indeterminate" : false} onCheckedChange={(v) => all(ids, v === true)} />
      <span>{title} ({ids.length})</span>
    </li>
  );
}

// ---------------------------------------------------------------------------

export function DuplicatesSection({ accountName, dups }: { accountName: string; dups: Duplicates }) {
  const router = useRouter();
  const toast = useToast();
  const lines = React.useMemo(() => new Map([...dups.batches.map((l) => [l.id, l] as const), ...[...dups.likely, ...dups.weaker].map((p) => [p.remove.id, p.remove] as const)]), [dups]);
  const { sel, set, all, clear } = useSelection([...dups.batches.map((l) => l.id), ...dups.likely.map((p) => p.remove.id)]);
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const closing = useClosing();
  const chosen = [...sel].map((id) => lines.get(id)!).filter(Boolean);
  const filed = chosen.filter((l) => l.status === "categorized");
  const total = (ls: CleanLine[]) => ls.reduce((s, l) => s + l.amount_cents, 0);
  const nothing = !dups.batches.length && !dups.likely.length && !dups.weaker.length;

  const go = async () => {
    setBusy(true);
    closing.clearError();
    const r = await removeDuplicatesAction(chosen.map((l) => l.id), closing.password);
    setBusy(false);
    if (!r.ok) return closing.fail(r);
    setConfirming(false);
    clear();
    toast({ title: `${r.data!.removed} ${r.data!.removed === 1 ? "line" : "lines"} removed`, description: r.data!.reopened ? `${r.data!.reopened} other ${r.data!.reopened === 1 ? "line" : "lines"} went back to For review, because ${r.data!.reopened === 1 ? "it" : "they"} shared a transaction with a removed line.` : undefined, tone: r.data!.reopened ? "warning" : "success" });
    router.refresh();
  };

  return (
    <Section title="Money that came in twice" intro={<>Lines in {accountName} that look like the same money from two sources. Removing one excludes it; if it’s in your books, what it became is deleted first. The copy kept is the feed’s, or else the one imported first.</>}>
      {nothing ? (
        <p className="text-sm text-muted">No duplicates found in {accountName}.</p>
      ) : (
        <>
          <ul aria-label="Possible duplicates" className="rounded-lg border border-border">
            {dups.batches.length > 0 && (
              <>
                <GroupHeader title={`Square payouts of sales the Square feed already has (from ${formatDate(dups.feedStart!)})`} ids={dups.batches.map((l) => l.id)} sel={sel} all={all} />
                {dups.batches.map((l) => (
                  <Row key={l.id} checked={sel.has(l.id)} onChange={(v) => set(l.id, v)} label={`Remove ${l.description}, ${formatDate(l.posted_date)}, ${formatMoney(Math.abs(l.amount_cents))}`} cents={l.amount_cents}>
                    <LineText l={l} />
                  </Row>
                ))}
              </>
            )}
            {dups.likely.length > 0 && (
              <>
                <GroupHeader title="Same amount, close date and similar description" ids={dups.likely.map((p) => p.remove.id)} sel={sel} all={all} />
                {dups.likely.map((p) => <PairRow key={p.remove.id} p={p} checked={sel.has(p.remove.id)} onChange={(v) => set(p.remove.id, v)} />)}
              </>
            )}
          </ul>
          {dups.weaker.length > 0 && (
            <details className="rounded-lg border border-border">
              <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Weaker matches: same amount within 3 days, different description ({dups.weaker.length})</summary>
              <p className="px-3 pb-2 text-sm text-muted">Often these are different things that happen to cost the same. Only pick the ones you know are the same money.</p>
              <ul aria-label="Weaker matches" className="border-t border-border">
                {dups.weaker.map((p) => <PairRow key={p.remove.id} p={p} checked={sel.has(p.remove.id)} onChange={(v) => set(p.remove.id, v)} />)}
              </ul>
            </details>
          )}
          {!confirming ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => setConfirming(true)} disabled={!chosen.length}>Remove {chosen.length} {chosen.length === 1 ? "line" : "lines"}…</Button>
              <span className="text-sm text-muted">{chosen.length ? `${signed(total(chosen))} in all` : "Choose the lines to remove"}</span>
            </div>
          ) : (
            <Banner tone="warning" title={`Remove ${chosen.length} ${chosen.length === 1 ? "line" : "lines"}?`}>
              <p>
                {filed.length ? <>{filed.length} of them {filed.length === 1 ? "is" : "are"} in your books now ({signed(total(filed))}). What they became is deleted. </> : null}
                All {chosen.length} move to Excluded, where you can restore any of them.
              </p>
              {closing.field}
              {closing.error && <p className="mt-2 font-semibold text-danger">{closing.error}</p>}
              <div className="mt-3 flex gap-3">
                <Button onClick={go} loading={busy}>Remove them</Button>
                <Button variant="secondary" onClick={() => { setConfirming(false); closing.clearError(); }} disabled={busy}>Cancel</Button>
              </div>
            </Banner>
          )}
        </>
      )}
    </Section>
  );
}

function PairRow({ p, checked, onChange }: { p: Duplicates["likely"][number]; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row checked={checked} onChange={onChange} label={`Remove ${p.remove.description}, ${formatDate(p.remove.posted_date)}, ${formatMoney(Math.abs(p.remove.amount_cents))}`} cents={p.remove.amount_cents}>
      <span className="grid gap-1 sm:grid-cols-2 sm:gap-4">
        <span className="min-w-0"><span className="text-xs font-semibold text-danger">Remove</span><LineText l={p.remove} /></span>
        <span className="min-w-0"><span className="text-xs font-semibold text-muted">Keep</span><LineText l={p.keep} /></span>
      </span>
    </Row>
  );
}

// ---------------------------------------------------------------------------

export function MoveSection({ accountId, accountName, files, others }: { accountId: string; accountName: string; files: ImportFile[]; others: { id: string; name: string }[] }) {
  const router = useRouter();
  const toast = useToast();
  const [file, setFile] = React.useState<string | null>(null);
  const [to, setTo] = React.useState("");
  const [preview, setPreview] = React.useState<MovePreview | null>(null);
  const [busy, setBusy] = React.useState(false);
  const closing = useClosing();
  const args = () => ({ fromAccountId: accountId, toAccountId: to, importJobId: file! });

  const check = async () => {
    closing.clearError();
    setBusy(true);
    const r = await previewMoveAction(args());
    setBusy(false);
    if (!r.ok) return closing.fail(r);
    setPreview(r.data!);
  };
  const go = async () => {
    setBusy(true);
    closing.clearError();
    const r = await moveLinesAction(args(), closing.password);
    setBusy(false);
    if (!r.ok) return closing.fail(r);
    toast({ title: `${r.data!.moved} ${r.data!.moved === 1 ? "line" : "lines"} moved to ${preview?.toName}`, description: [r.data!.alreadyThere ? `${r.data!.alreadyThere} ${r.data!.alreadyThere === 1 ? "was" : "were"} already there, so ${r.data!.alreadyThere === 1 ? "it was" : "they were"} excluded here instead.` : "", "They’re waiting in For review there."].filter(Boolean).join(" ") });
    setPreview(null);
    setFile(null);
    router.refresh();
  };

  return (
    <Section title="A statement in the wrong account" intro={<>If a file uploaded into {accountName} is really another account’s statement (Square Checking’s, say), move its lines there. Anything they became in {accountName} is deleted, and they wait in For review in the other account, with transfers suggested where both sides are there.</>}>
      {files.length === 0 ? (
        <p className="text-sm text-muted">No statement files have lines in {accountName}. Lines from a bank or Square connection can’t be moved.</p>
      ) : (
        <>
          <fieldset className="rounded-lg border border-border">
            <legend className="sr-only">Statement file</legend>
            {files.map((f) => (
              <label key={f.id} className="flex items-center gap-3 border-b border-border px-3 py-2 text-sm last:border-b-0 hover:bg-surface">
                <input type="radio" name="move-file" className="size-4 accent-accent" checked={file === f.id} onChange={() => { setFile(f.id); setPreview(null); }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{f.file_name}</span>
                  <span className="block text-xs text-muted">Uploaded {formatDate(f.imported)} · {f.lines} {f.lines === 1 ? "line" : "lines"}{f.first ? `, ${formatDate(f.first)} to ${formatDate(f.last!)}` : ""} · {f.in_books} in your books</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Move its lines to" className="w-72">
              <Select value={to} onChange={(e) => { setTo(e.target.value); setPreview(null); }}>
                <option value="">Choose an account</option>
                {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </Select>
            </Field>
            <Button variant="secondary" onClick={check} disabled={!file || !to} loading={busy && !preview}>Preview</Button>
            <Link href="/accounting/accounts/new" className="self-center text-sm font-semibold text-accent underline-offset-2 hover:underline">Add an account</Link>
          </div>
          {preview && (
            <Banner tone="warning" title={`Move ${preview.lines} ${preview.lines === 1 ? "line" : "lines"} from ${preview.fromName} to ${preview.toName}?`}>
              <p>
                {preview.inBooks ? <>{preview.inBooks} of them {preview.inBooks === 1 ? "is" : "are"} in your books now. What they became is deleted (a transfer’s other side goes back to For review). </> : null}
                {preview.alreadyThere ? <>{preview.alreadyThere} {preview.alreadyThere === 1 ? "is" : "are"} already in {preview.toName}, so {preview.alreadyThere === 1 ? "it’s" : "they’re"} excluded here instead. </> : null}
                The rest wait in For review in {preview.toName}.
              </p>
              {closing.field}
              <div className="mt-3 flex gap-3">
                <Button onClick={go} loading={busy}>Move them</Button>
                <Button variant="secondary" onClick={() => setPreview(null)} disabled={busy}>Cancel</Button>
              </div>
            </Banner>
          )}
          {closing.error && <Banner tone="danger" title="Nothing was moved">{closing.error}</Banner>}
        </>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------

export function TransfersSection({ accountName, pairs }: { accountName: string; pairs: TransferPair[] }) {
  const router = useRouter();
  const toast = useToast();
  const key = (p: TransferPair) => p.line.id;
  const sure = pairs.filter((p) => p.looksLikeTransfer);
  const unsure = pairs.filter((p) => !p.looksLikeTransfer);
  const { sel, set, all, clear } = useSelection(sure.map(key));
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const closing = useClosing();
  const chosen = pairs.filter((p) => sel.has(key(p)));
  const filed = chosen.filter((p) => p.line.status === "categorized" || p.other.status === "categorized").length;

  const go = async () => {
    setBusy(true);
    closing.clearError();
    const r = await recordTransfersAction(chosen.map((p) => ({ lineId: p.line.id, otherLineId: p.other.id })), closing.password);
    setBusy(false);
    if (!r.ok) return closing.fail(r);
    setConfirming(false);
    clear();
    toast({ title: `${r.data!.recorded} ${r.data!.recorded === 1 ? "transfer" : "transfers"} recorded` });
    router.refresh();
  };

  const row = (p: TransferPair) => (
    <Row key={key(p)} checked={sel.has(key(p))} onChange={(v) => set(key(p), v)} label={`Transfer: ${p.line.description} and ${p.other.description}, ${formatMoney(Math.abs(p.line.amount_cents))}`} cents={p.line.amount_cents}>
      <span className="grid gap-1 sm:grid-cols-2 sm:gap-4">
        <LineText l={p.line} />
        <span className="min-w-0"><span className="text-xs text-muted">{p.line.amount_cents < 0 ? "Arrives in" : "Came from"} {p.other.account_name}</span><LineText l={p.other} /></span>
      </span>
    </Row>
  );

  return (
    <Section title="Transfers filed as two things" intro={<>The same money leaving {accountName} and arriving in another of your accounts within 3 days. Filed separately (as owner draws and owner investment, say), it overstates both. Each pair you choose becomes one transfer.</>}>
      {pairs.length === 0 ? (
        <p className="text-sm text-muted">No unpaired transfers found for {accountName}. If another account’s statement is in the wrong place, move it first.</p>
      ) : (
        <>
          <ul aria-label="Transfer pairs" className="rounded-lg border border-border">
            {sure.length > 0 && <><GroupHeader title="Described as a transfer or payout" ids={sure.map(key)} sel={sel} all={all} />{sure.map(row)}</>}
            {unsure.length > 0 && <><GroupHeader title="Same amount only: check these" ids={unsure.map(key)} sel={sel} all={all} />{unsure.map(row)}</>}
          </ul>
          {!confirming ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => setConfirming(true)} disabled={!chosen.length}>Record {chosen.length} {chosen.length === 1 ? "transfer" : "transfers"}…</Button>
            </div>
          ) : (
            <Banner tone="warning" title={`Record ${chosen.length} ${chosen.length === 1 ? "transfer" : "transfers"}?`}>
              <p>{filed ? <>{filed} of these pairs {filed === 1 ? "has" : "have"} a side in your books now. What it became is deleted and replaced by the transfer. </> : null}Each pair is filed as one transfer between the two accounts.</p>
              {closing.field}
              {closing.error && <p className="mt-2 font-semibold text-danger">{closing.error}</p>}
              <div className="mt-3 flex gap-3">
                <Button onClick={go} loading={busy}>Record them</Button>
                <Button variant="secondary" onClick={() => { setConfirming(false); closing.clearError(); }} disabled={busy}>Cancel</Button>
              </div>
            </Banner>
          )}
        </>
      )}
    </Section>
  );
}
