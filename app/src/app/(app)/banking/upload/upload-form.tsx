"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import {
  Amount, Banner, Button, Checkbox, Field, FileDrop, Select, Stepper, Table, TBody, Td, Th, THead, Tr, buttonStyles, formatDate,
} from "@/components/ui";
import {
  applyMapping, detectKind, guessMapping, MAX_STATEMENT_BYTES, parseCsv, parseOfx, STATEMENT_ACCEPT, type CsvMapping, type DateOrder, type ParseResult,
} from "@/lib/banking/parse";
import type { ImportResult } from "@/lib/services/banking";
import type { StatementWarning } from "@/lib/services/statement-check";
import { checkStatementAction, importStatementAction } from "../actions";

type Acct = { id: string; name: string; isCard: boolean; lastImport: string | null };
type Loaded = { name: string; text: string; kind: "csv" | "ofx"; rows: string[][] };

const STEPS = ["Account and file", "Check the columns", "Done"];
const ORDERS: { v: DateOrder; label: string }[] = [{ v: "MDY", label: "Month/day/year" }, { v: "DMY", label: "Day/month/year" }, { v: "YMD", label: "Year-month-day" }];

export function UploadForm({ accounts, accountId }: { accounts: Acct[]; accountId: string | null }) {
  const router = useRouter();
  const [step, setStep] = React.useState(0);
  const [account, setAccount] = React.useState(accountId ?? (accounts.length === 1 ? accounts[0].id : ""));
  const [file, setFile] = React.useState<Loaded | null>(null);
  const [mapping, setMapping] = React.useState<CsvMapping | null>(null);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<ImportResult | null>(null);
  const [warnings, setWarnings] = React.useState<StatementWarning[]>([]);
  const [confirmed, setConfirmed] = React.useState(false);
  const acct = accounts.find((a) => a.id === account);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => { if (step > 0) headingRef.current?.focus(); }, [step]);

  const onFiles = async (files: File[], rejected: { file: File; reason: string }[]) => {
    setError(null);
    if (rejected.length) return setError({ message: rejected[0].reason, field: "file" });
    const f = files[0];
    if (!f) return;
    if (f.size > MAX_STATEMENT_BYTES) return setError({ message: "That file is larger than 3 MB. Download a shorter date range from your bank.", field: "file" });
    const text = await f.text();
    if (!text.trim()) return setError({ message: "That file is empty", field: "file" });
    const kind = detectKind(text, f.name);
    const rows = kind === "csv" ? parseCsv(text) : [];
    if (kind === "csv" && rows.length === 0) return setError({ message: "There's nothing to read in that file", field: "file" });
    setFile({ name: f.name, text, kind, rows });
    if (kind === "csv") {
      const g = guessMapping(rows);
      setMapping(acct?.isCard ? { ...g, flipSign: g.amount != null && cardChargesPositive(rows, g) } : g);
    } else setMapping(null);
  };

  const parsed: ParseResult | null = React.useMemo(() => {
    if (!file) return null;
    if (file.kind === "ofx") return parseOfx(file.text);
    return mapping ? applyMapping(file.rows, mapping) : null;
  }, [file, mapping]);

  // does the file belong to this account? Asked again when the account or the columns change.
  const [checkAgain, setCheckAgain] = React.useState(0);
  React.useEffect(() => {
    if (step !== 1 || !file || !account) return;
    let current = true;
    const t = setTimeout(async () => {
      const r = await checkStatementAction({ accountId: account, fileName: file.name, text: file.text, mapping: file.kind === "csv" ? mapping : null });
      if (!current) return;
      setWarnings(r.ok ? r.data ?? [] : []); // a failed check is asked again by the import itself
      setConfirmed(false);
    }, 150);
    return () => { current = false; clearTimeout(t); };
  }, [step, file, account, mapping, checkAgain]);
  const mustConfirm = warnings.some((w) => w.tone === "stop");
  const suggested = warnings.find((w) => w.suggested)?.suggested;

  const next = () => {
    if (!account) return setError({ message: "Choose the account this statement is for", field: "account" });
    if (!file) return setError({ message: "Choose a file", field: "file" });
    setError(null);
    setStep(1);
  };

  const submit = async () => {
    if (!file || !parsed) return;
    if (parsed.lines.length === 0) return setError({ message: "None of the rows can be read with these columns. Check the date and amount columns." });
    setBusy(true);
    setError(null);
    const r = await importStatementAction({ accountId: account, fileName: file.name, text: file.text, mapping: file.kind === "csv" ? mapping : null }, confirmed);
    setBusy(false);
    if (!r.ok && r.field === "confirm") setCheckAgain((n) => n + 1);
    if (!r.ok) return setError({ message: r.message, field: r.field });
    setResult(r.data!);
    setStep(2);
    router.refresh();
  };

  const header = file?.kind === "csv" && mapping?.hasHeader ? file.rows[0] : null;
  const width = file?.kind === "csv" ? Math.max(...file.rows.slice(0, 20).map((r) => r.length)) : 0;
  const colOptions = Array.from({ length: width }, (_, i) => ({ v: i, label: header?.[i]?.trim() ? `${header[i].trim()} (column ${i + 1})` : `Column ${i + 1}${file?.rows[mapping?.hasHeader ? 1 : 0]?.[i] ? `: ${file.rows[mapping?.hasHeader ? 1 : 0][i].slice(0, 20)}` : ""}` }));
  const set = (patch: Partial<CsvMapping>) => setMapping((m) => (m ? { ...m, ...patch } : m));
  const twoColumns = mapping ? mapping.amount == null : false;

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <nav aria-label="Steps" className="overflow-x-auto"><Stepper steps={STEPS} current={step} /></nav>

      {step === 0 && (
        <div className="flex flex-col gap-5">
          <Field label="Account" error={error?.field === "account" ? error.message : undefined} className="max-w-sm"
            help={acct?.lastImport ? `Last imported ${formatDate(acct.lastImport)}. Lines already imported are skipped.` : "Lines you've already imported are skipped, so overlapping dates are fine."}>
            <Select value={account} onChange={(e) => { setAccount(e.target.value); setError(null); }}>
              <option value="">Choose an account</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.isCard ? " (card)" : ""}</option>)}
            </Select>
          </Field>
          <div className="flex flex-col gap-2">
            <FileDrop accept={STATEMENT_ACCEPT} maxBytes={MAX_STATEMENT_BYTES} onFiles={onFiles} label="Drop a statement here or browse"
              hint="CSV, QFX, OFX or .qbo, up to 3 MB" error={error?.field === "file" ? error.message : undefined} />
            {file && (
              <p className="text-sm" role="status">
                <span className="font-semibold wrap-anywhere">{file.name}</span>
                <span className="text-muted"> · {file.kind === "ofx" ? "bank download (OFX)" : `spreadsheet (CSV), ${file.rows.length} rows`}</span>
              </p>
            )}
          </div>
          <details className="max-w-2xl text-sm text-muted">
            <summary className="cursor-pointer font-semibold text-fg">Where do I get this file?</summary>
            <p className="mt-2">Sign in to your bank’s website, open the account, and look for Download or Export transactions. Pick a date range that starts after your last import, and choose CSV, QFX or OFX (sometimes called Quicken or Web Connect).</p>
          </details>
          {error && !error.field && <Banner tone="danger" title="Can't use that file">{error.message}</Banner>}
          <div className="flex gap-3"><Button onClick={next}>Next</Button><Link href="/banking" className={buttonStyles({ variant: "ghost" })}>Cancel</Link></div>
        </div>
      )}

      {step === 1 && file && parsed && (
        <div className="flex flex-col gap-5">
          <h2 ref={headingRef} tabIndex={-1} className="text-base font-semibold outline-none">
            {file.kind === "csv" ? "Tell us what each column holds" : "Check these look right"}
          </h2>
          {warnings.map((w) => (
            <Banner key={w.key} tone={w.tone === "stop" ? "warning" : "info"} title={w.title}>{w.detail}</Banner>
          ))}
          {mustConfirm && (
            <div className="flex flex-col items-start gap-3">
              {suggested && <Button variant="secondary" onClick={() => { setAccount(suggested.id); setWarnings([]); setConfirmed(false); setError(null); }}>Use {suggested.name} instead</Button>}
              <Checkbox label={`I’ve checked: import it into ${acct?.name} anyway`} checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} />
            </div>
          )}
          {file.kind === "csv" && mapping && (
            <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <legend className="sr-only">Columns</legend>
              <div className="sm:col-span-2 lg:col-span-3"><Checkbox label="The first row is column names" checked={mapping.hasHeader} onCheckedChange={(v) => set({ hasHeader: !!v })} /></div>
              <Field label="Date"><Select value={mapping.date} onChange={(e) => set({ date: Number(e.target.value) })}>{colOptions.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</Select></Field>
              <Field label="Date format"><Select value={mapping.dateOrder} onChange={(e) => set({ dateOrder: e.target.value as DateOrder })}>{ORDERS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</Select></Field>
              <Field label="Description"><Select value={mapping.description} onChange={(e) => set({ description: Number(e.target.value) })}>{colOptions.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</Select></Field>
              <Field label="Amounts are in">
                <Select value={twoColumns ? "two" : "one"} onChange={(e) => set(e.target.value === "two" ? { amount: null, moneyOut: mapping.moneyOut ?? mapping.amount ?? 0, moneyIn: mapping.moneyIn ?? Math.min(width - 1, (mapping.amount ?? 0) + 1) } : { amount: mapping.moneyOut ?? mapping.moneyIn ?? 0, moneyOut: null, moneyIn: null })}>
                  <option value="one">One amount column</option>
                  <option value="two">Separate out and in columns</option>
                </Select>
              </Field>
              {twoColumns ? (
                <>
                  <Field label="Money out"><Select value={mapping.moneyOut ?? ""} onChange={(e) => set({ moneyOut: e.target.value === "" ? null : Number(e.target.value) })}><option value="">None</option>{colOptions.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</Select></Field>
                  <Field label="Money in"><Select value={mapping.moneyIn ?? ""} onChange={(e) => set({ moneyIn: e.target.value === "" ? null : Number(e.target.value) })}><option value="">None</option>{colOptions.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</Select></Field>
                </>
              ) : (
                <Field label="Amount"><Select value={mapping.amount ?? 0} onChange={(e) => set({ amount: Number(e.target.value) })}>{colOptions.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</Select></Field>
              )}
              <Field label="Memo (optional)"><Select value={mapping.memo ?? ""} onChange={(e) => set({ memo: e.target.value === "" ? null : Number(e.target.value) })}><option value="">None</option>{colOptions.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</Select></Field>
              <div className="flex flex-col gap-2 sm:col-span-2 lg:col-span-3">
                <Checkbox label="Amounts use a comma for cents (1.234,56)" checked={mapping.decimalComma} onCheckedChange={(v) => set({ decimalComma: !!v })} />
                {!twoColumns && <Checkbox label="Money out is shown as positive (common on card statements)" checked={mapping.flipSign} onCheckedChange={(v) => set({ flipSign: !!v })} />}
              </div>
            </fieldset>
          )}

          <p className="text-sm" role="status">
            <strong className="num">{parsed.lines.length}</strong> {parsed.lines.length === 1 ? "line" : "lines"} to import into <strong className="wrap-anywhere">{acct?.name}</strong>
            {parsed.errors.length > 0 && <span className="text-danger"> · {parsed.errors.length} {parsed.errors.length === 1 ? "row" : "rows"} can’t be read and will be left out</span>}
            {parsed.balance && <span className="text-muted"> · the bank’s balance: <Amount cents={parsed.balance.cents} /></span>}
          </p>
          {parsed.lines.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <caption className="sr-only">The first lines of the file, as they’ll be imported</caption>
                <THead><tr><Th>Date</Th><Th>Description</Th><Th numeric>Money out</Th><Th numeric>Money in</Th></tr></THead>
                <TBody>
                  {parsed.lines.slice(0, 8).map((l) => (
                    <Tr key={l.row}>
                      <Td className="num whitespace-nowrap">{formatDate(l.date)}</Td>
                      <Td className="max-w-md wrap-anywhere">{l.description}</Td>
                      <Td numeric>{l.amountCents < 0 ? <Amount cents={-l.amountCents} /> : ""}</Td>
                      <Td numeric>{l.amountCents > 0 ? <Amount cents={l.amountCents} /> : ""}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
              {parsed.lines.length > 8 && <p className="border-t border-border px-3 py-2 text-xs text-muted">and {parsed.lines.length - 8} more</p>}
            </div>
          )}
          {parsed.errors.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer font-semibold">Rows that can’t be read</summary>
              <ul className="mt-2 list-disc pl-5 text-muted">{parsed.errors.slice(0, 10).map((e) => <li key={e.row}>Row {e.row}: {e.message}</li>)}</ul>
            </details>
          )}
          {error && <Banner tone="danger" title="Not imported">{error.message}</Banner>}
          <div className="flex flex-wrap gap-3">
            <Button onClick={submit} loading={busy} disabled={parsed.lines.length === 0 || (mustConfirm && !confirmed)}>Import {parsed.lines.length} {parsed.lines.length === 1 ? "line" : "lines"}</Button>
            <Button variant="secondary" onClick={() => { setStep(0); setError(null); setWarnings([]); }} disabled={busy}>Back</Button>
          </div>
        </div>
      )}

      {step === 2 && result && (
        <div className="flex flex-col gap-4">
          <h2 ref={headingRef} tabIndex={-1} className="flex items-center gap-2 text-base font-semibold outline-none">
            <CheckCircle2 aria-hidden className="size-5 text-success" />
            {result.added === 0 ? "Nothing new in that file" : `${result.added} new ${result.added === 1 ? "line" : "lines"} imported`}
          </h2>
          <ul className="flex flex-col gap-1 text-sm">
            {result.duplicates > 0 && <li>{result.duplicates} {result.duplicates === 1 ? "line was" : "lines were"} already imported, so {result.duplicates === 1 ? "it was" : "they were"} skipped.</li>}
            {result.autoAdded > 0 && <li>{result.autoAdded} {result.autoAdded === 1 ? "was" : "were"} added to your books by rules set to do it automatically.</li>}
            {result.errors.length > 0 && <li className="text-danger">{result.errors.length} {result.errors.length === 1 ? "row" : "rows"} couldn’t be read and {result.errors.length === 1 ? "was" : "were"} left out.</li>}
            {result.added - result.autoAdded > 0 && <li>{result.added - result.autoAdded} {result.added - result.autoAdded === 1 ? "is" : "are"} waiting for you to review.</li>}
          </ul>
          <div className="flex flex-wrap gap-3">
            <Link href={`/banking?account=${account}`} className={buttonStyles()}>Review transactions</Link>
            <Button variant="secondary" onClick={() => { setStep(0); setFile(null); setMapping(null); setResult(null); setWarnings([]); }}>Upload another</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** on a card account, a file whose amounts are mostly positive almost always lists charges as positive */
function cardChargesPositive(rows: string[][], m: CsvMapping) {
  const r = applyMapping(rows, m);
  const pos = r.lines.filter((l) => l.amountCents > 0).length;
  return r.lines.length > 0 && pos / r.lines.length > 0.6;
}
