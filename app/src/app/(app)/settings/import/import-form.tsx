"use client";
import * as React from "react";
import Link from "next/link";
import { Download, Upload } from "lucide-react";
import { Banner, Button, Card, Field, Select, Table, TBody, Td, Th, THead, Tr, buttonStyles, useToast } from "@/components/ui";
import { parseCsv } from "@/lib/banking/parse";
import { IMPORT_FIELDS, IMPORT_KINDS, KIND_LABEL, guessImportMapping, type ImportKind, type ImportMapping } from "@/lib/import/fields";
import { importRows, previewImport } from "./actions";

type Plan = { row: number; name: string; status: "new" | "skip" | "error"; message: string | null };
const LIST: Record<ImportKind, string> = { customers: "/sales/customers", vendors: "/expenses/vendors", products: "/sales/products" };
const MAX_BYTES = 3 * 1024 * 1024;

/** pick a kind, choose a CSV, match its columns, check the preview, import */
export function ImportForm({ initialKind }: { initialKind: ImportKind }) {
  const toast = useToast();
  const [kind, setKind] = React.useState<ImportKind>(initialKind);
  const [file, setFile] = React.useState<{ name: string; header: string[]; rows: string[][] } | null>(null);
  const [mapping, setMapping] = React.useState<ImportMapping>({});
  const [plan, setPlan] = React.useState<Plan[] | null>(null);
  const [done, setDone] = React.useState<{ created: number; skipped: number; problems: Plan[] } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const fields = IMPORT_FIELDS[kind];
  const label = KIND_LABEL[kind];

  // the preview follows the file, the kind and the mapping; a newer request wins
  const asked = React.useRef(0);
  function preview(k: ImportKind, rows: string[][], m: ImportMapping) {
    const n = ++asked.current;
    setPlan(null);
    start(async () => {
      const r = await previewImport(k, rows, m);
      if (n !== asked.current) return;
      if (r.ok) { setPlan(r.data); setError(null); } else setError(r.message);
    });
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    setDone(null);
    setError(null);
    if (!f) return;
    if (f.size > MAX_BYTES) return setError("That file is larger than 3 MB. Split it into smaller files.");
    const rows = parseCsv(await f.text());
    if (rows.length < 2) return setError("That file has no rows under its header. Save the sheet as CSV and try again.");
    const [header, ...body] = rows;
    const m = guessImportMapping(kind, header);
    setFile({ name: f.name, header, rows: body });
    setMapping(m);
    preview(kind, body, m);
  }
  function changeKind(k: ImportKind) {
    setKind(k);
    setDone(null);
    if (file) {
      const m = guessImportMapping(k, file.header);
      setMapping(m);
      preview(k, file.rows, m);
    }
  }
  const ready = plan?.filter((p) => p.status === "new").length ?? 0;

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <Card title="1. What are you importing?">
        <div className="flex flex-col gap-3">
          <div role="radiogroup" aria-label="What you're importing" className="flex flex-wrap gap-2">
            {IMPORT_KINDS.map((k) => (
              <label key={k} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm has-checked:border-accent has-checked:bg-accent-subtle">
                <input type="radio" name="kind" checked={kind === k} onChange={() => changeKind(k)} className="accent-(--ds-color-accent)" />
                <span className="capitalize">{KIND_LABEL[k].many}</span>
              </label>
            ))}
          </div>
          <p className="text-sm text-muted">
            No file yet? <a href={`/settings/import/template?kind=${kind}`} className="text-accent underline underline-offset-2" download><Download aria-hidden className="mr-1 inline size-3.5" />Download a sample sheet</a> with the columns, fill it in, and save it as CSV.
          </p>
        </div>
      </Card>

      <Card title="2. Choose the file">
        <div className="flex flex-wrap items-center gap-3">
          <label className={buttonStyles({ variant: "secondary" })}>
            <Upload aria-hidden className="size-4" />{file ? "Choose another file" : "Choose a CSV file"}
            <input type="file" accept=".csv,.txt,text/csv" className="sr-only" aria-label="CSV file" onChange={onFile} />
          </label>
          {file && <span className="text-sm">{file.name}: {file.rows.length.toLocaleString()} row{file.rows.length === 1 ? "" : "s"}</span>}
        </div>
        <p className="mt-2 text-xs text-muted">From Excel or Google Sheets: File, then Save as or Download, then CSV. The first row must be the column names.</p>
      </Card>

      {error && <Banner tone="danger" title="Can’t import this yet">{error}</Banner>}

      {file && (
        <Card title="3. Match the columns">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {fields.map((f) => (
              <Field key={f.key} label={f.label} required={f.required}>
                <Select value={String(mapping[f.key] ?? -1)} onChange={(e) => { const m = { ...mapping, [f.key]: Number(e.target.value) }; setMapping(m); preview(kind, file.rows, m); }}>
                  <option value="-1">{f.required ? "Choose a column" : "Leave blank"}</option>
                  {file.header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                </Select>
              </Field>
            ))}
          </div>
          {kind === "products" && (
            <p className="mt-3 text-xs text-muted">Type can be Service, Non-inventory or Inventory; blank means a service, or non-inventory when there’s a cost. Accounts are matched by name; blank uses Service income or Product sales, and Product orders or Cost of goods sold. A quantity on hand makes it inventory, counted from today.</p>
          )}
        </Card>
      )}

      {file && plan && !done && (
        <Card title="4. Check and import">
          <div className="flex flex-col gap-3">
            <p className="text-sm">
              <strong>{ready.toLocaleString()}</strong> ready to import
              {plan.some((p) => p.status === "skip") && <>, {plan.filter((p) => p.status === "skip").length} already in your list (skipped)</>}
              {plan.some((p) => p.status === "error") && <>, <span className="text-danger">{plan.filter((p) => p.status === "error").length} with a problem</span> (fix them in the file, or import the rest)</>}.
            </p>
            <div className="max-h-96 overflow-auto rounded-lg border border-border">
              <Table>
                <caption className="sr-only">Import preview</caption>
                <THead><tr><Th numeric>Row</Th><Th>Name</Th><Th>Result</Th></tr></THead>
                <TBody>
                  {plan.slice(0, 500).map((p) => (
                    <Tr key={p.row}>
                      <Td numeric>{p.row}</Td>
                      <Td>{p.name || <span className="text-muted">(blank)</span>}</Td>
                      <Td className={p.status === "error" ? "text-danger" : p.status === "skip" ? "text-muted" : ""}>{p.status === "new" ? "Ready" : p.message}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            </div>
            <div>
              <Button disabled={!ready} loading={pending} onClick={() => start(async () => {
                const r = await importRows(kind, file.rows, mapping);
                if (!r.ok) { setError(r.message); return; }
                setDone(r.data);
                toast({ tone: "success", title: `Imported ${r.data.created} ${r.data.created === 1 ? label.one : label.many}` });
              })}>Import {ready.toLocaleString()} {ready === 1 ? label.one : label.many}</Button>
            </div>
          </div>
        </Card>
      )}

      {done && (
        <Banner tone={done.problems.length ? "warning" : "success"} title={`Imported ${done.created} ${done.created === 1 ? label.one : label.many}`}>
          {done.skipped > 0 && <>{done.skipped} already in your list were skipped. </>}
          {done.problems.length > 0 && <>{done.problems.length} weren’t imported: {done.problems.slice(0, 5).map((p) => `row ${p.row} (${p.message})`).join(", ")}{done.problems.length > 5 ? "…" : ""}. </>}
          <Link href={LIST[kind]} className="underline underline-offset-2">See your {label.many}</Link>.
        </Banner>
      )}
    </div>
  );
}
