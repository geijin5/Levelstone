"use client";
import * as React from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { Banner, Button, Checkbox, Combobox, Field, IconButton, Input, Select, buttonStyles, cn } from "@/components/ui";
import type { RuleInput } from "@/lib/services/banking";
import { saveRuleAction } from "../actions";

type Opt = { value: string; label: string; hint?: string };
type Cond = { key: number; field: "description" | "amount"; op: string; value: string };
type Split = { key: number; accountId: string | null; percent: string };
export type RuleFormData = { categories: Opt[]; payees: (Opt & { group: string })[]; bankAccounts: { id: string; name: string }[] };
export type RuleInitial = {
  id: string; name: string; direction: "in" | "out"; bankAccountIds: string[] | null; matchMode: "all" | "any";
  conditions: { field: "description" | "amount"; op: string; value: string }[];
  action: "categorize" | "exclude"; splits: { accountId: string; percent: number }[]; contactId: string | null; memo: string | null; autoConfirm: boolean;
};

const DESC_OPS = [{ v: "contains", l: "contains" }, { v: "not_contains", l: "doesn't contain" }, { v: "is", l: "is exactly" }, { v: "starts_with", l: "starts with" }];
const AMT_OPS = [{ v: "equals", l: "equals" }, { v: "more_than", l: "is more than" }, { v: "less_than", l: "is less than" }];

/** preset: starting a rule from a bank line (its words and direction) */
export function RuleForm({ data, initial, preset }: { data: RuleFormData; initial?: RuleInitial; preset?: { name: string; text: string; direction: "in" | "out" } }) {
  const [name, setName] = React.useState(initial?.name ?? preset?.name ?? "");
  const [direction, setDirection] = React.useState<"in" | "out">(initial?.direction ?? preset?.direction ?? "out");
  const [allAccounts, setAllAccounts] = React.useState(!initial?.bankAccountIds);
  const [accounts, setAccounts] = React.useState<Set<string>>(new Set(initial?.bankAccountIds ?? []));
  const [matchMode, setMatchMode] = React.useState<"all" | "any">(initial?.matchMode ?? "all");
  const [conds, setConds] = React.useState<Cond[]>((initial?.conditions ?? [{ field: "description", op: "contains", value: preset?.text ?? "" }]).map((c, i) => ({ ...c, key: i })));
  const [action, setAction] = React.useState<"categorize" | "exclude">(initial?.action ?? "categorize");
  const [splits, setSplits] = React.useState<Split[]>((initial?.splits.length ? initial.splits : [{ accountId: null as unknown as string, percent: 100 }]).map((s, i) => ({ key: i, accountId: s.accountId, percent: String(s.percent) })));
  const [contactId, setContactId] = React.useState<string | null>(initial?.contactId ?? null);
  const [memo, setMemo] = React.useState(initial?.memo ?? "");
  const [autoConfirm, setAutoConfirm] = React.useState(initial?.autoConfirm ?? false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const key = React.useRef(100);
  const fe = (f: string) => (error?.field === f || error?.field?.startsWith(`${f}.`) ? error.message : undefined);
  const totalPct = splits.reduce((a, s) => a + (Number(s.percent) || 0), 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (action === "categorize" && splits.some((s) => !s.accountId)) return setError({ message: "Choose a category", field: "splits" });
    if (!allAccounts && accounts.size === 0) return setError({ message: "Choose at least one account, or apply it to all", field: "bankAccountIds" });
    const input: RuleInput = {
      name, direction, matchMode, action, autoConfirm, memo: memo || null, contactId: action === "categorize" ? contactId : null,
      bankAccountIds: allAccounts ? null : [...accounts],
      conditions: conds.map((c) => ({ field: c.field, op: c.op as RuleInput["conditions"][number]["op"], value: c.value })),
      splits: action === "categorize" ? splits.map((s) => ({ accountId: s.accountId!, percent: Number(s.percent) })) : [],
    };
    setBusy(true);
    const r = await saveRuleAction(initial?.id ?? null, input);
    setBusy(false);
    if (r && !r.ok) setError({ message: r.message, field: r.field });
  };

  return (
    <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-6">
      <Field label="Rule name" error={fe("name")} className="max-w-md">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Phone bill" />
      </Field>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-base font-semibold">Which lines</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Money">
            <Select value={direction} onChange={(e) => setDirection(e.target.value as "in" | "out")}>
              <option value="out">Money out (spending, charges)</option>
              <option value="in">Money in (deposits, refunds)</option>
            </Select>
          </Field>
          <Field label="Lines must match">
            <Select value={matchMode} onChange={(e) => setMatchMode(e.target.value as "all" | "any")}>
              <option value="all">All of these conditions</option>
              <option value="any">Any of these conditions</option>
            </Select>
          </Field>
        </div>
        <div className="flex flex-col gap-2">
          <Checkbox label="In every bank and card account" checked={allAccounts} onCheckedChange={(v) => setAllAccounts(v === true)} />
          {!allAccounts && (
            <div role="group" aria-label="Accounts" className="flex flex-wrap gap-x-5 gap-y-2 pl-6">
              {data.bankAccounts.map((a) => (
                <Checkbox key={a.id} label={a.name} checked={accounts.has(a.id)} onCheckedChange={(v) => setAccounts((s) => { const n = new Set(s); if (v === true) n.add(a.id); else n.delete(a.id); return n; })} />
              ))}
            </div>
          )}
          {fe("bankAccountIds") && <p className="text-sm text-danger">{fe("bankAccountIds")}</p>}
        </div>
        <ul className="flex flex-col gap-2" aria-label="Conditions">
          {conds.map((c, i) => (
            <li key={c.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.5rem] gap-2 sm:grid-cols-[9rem_10rem_minmax(0,1fr)_2.5rem]">
              <Select aria-label={`Condition ${i + 1}: field`} value={c.field}
                onChange={(e) => setConds((cs) => cs.map((x) => (x.key === c.key ? { ...x, field: e.target.value as Cond["field"], op: e.target.value === "amount" ? "equals" : "contains" } : x)))}>
                <option value="description">Description</option><option value="amount">Amount</option>
              </Select>
              <Select aria-label={`Condition ${i + 1}: how`} value={c.op} onChange={(e) => setConds((cs) => cs.map((x) => (x.key === c.key ? { ...x, op: e.target.value } : x)))}>
                {(c.field === "amount" ? AMT_OPS : DESC_OPS).map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
              </Select>
              <Input aria-label={`Condition ${i + 1}: value`} value={c.value} maxLength={200} inputMode={c.field === "amount" ? "decimal" : undefined}
                placeholder={c.field === "amount" ? "25.00" : "Words on the statement"} aria-invalid={error?.field === `conditions.${i}.value` || undefined}
                onChange={(e) => setConds((cs) => cs.map((x) => (x.key === c.key ? { ...x, value: e.target.value } : x)))} className="col-span-2 sm:col-span-1" />
              {conds.length > 1 ? <IconButton label={`Remove condition ${i + 1}`} icon={<Trash2 />} onClick={() => setConds((cs) => cs.filter((x) => x.key !== c.key))} className="col-start-3 row-start-1 sm:col-start-auto sm:row-start-auto" /> : null}
            </li>
          ))}
        </ul>
        {fe("conditions") && <p className="text-sm text-danger">{fe("conditions")}</p>}
        {conds.length < 5 && (
          <Button size="sm" variant="ghost" className="w-fit" onClick={() => setConds((cs) => [...cs, { key: key.current++, field: "description", op: "contains", value: "" }])}>
            <Plus aria-hidden className="size-4" /> Add a condition
          </Button>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-base font-semibold">Then</legend>
        <div role="radiogroup" aria-label="What the rule does" className="flex flex-wrap gap-4 text-sm">
          {(["categorize", "exclude"] as const).map((a) => (
            <label key={a} className="flex items-center gap-2">
              <input type="radio" name="action" className="size-4 accent-accent" checked={action === a} onChange={() => setAction(a)} />
              {a === "categorize" ? "File it under a category" : "Exclude it from my books"}
            </label>
          ))}
        </div>
        {action === "categorize" && (
          <>
            <ul className="flex flex-col gap-2" aria-label="Categories">
              {splits.map((s, i) => (
                <li key={s.key} className="grid grid-cols-[minmax(0,1fr)_6rem_2.5rem] items-center gap-2">
                  <Combobox label={`Category ${i + 1}`} options={data.categories} value={s.accountId} onChange={(v) => setSplits((ss) => ss.map((x) => (x.key === s.key ? { ...x, accountId: v } : x)))} placeholder="Choose a category" />
                  {splits.length > 1 ? (
                    <span className="flex items-center gap-1">
                      <Input aria-label={`Category ${i + 1} percent`} inputMode="decimal" className="num text-right" value={s.percent} onChange={(e) => setSplits((ss) => ss.map((x) => (x.key === s.key ? { ...x, percent: e.target.value } : x)))} />
                      <span aria-hidden className="text-sm text-muted">%</span>
                    </span>
                  ) : <span className="text-sm text-muted">100%</span>}
                  {splits.length > 1 ? <IconButton label={`Remove category ${i + 1}`} icon={<Trash2 />} onClick={() => setSplits((ss) => ss.filter((x) => x.key !== s.key))} /> : <span />}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" variant="ghost" onClick={() => setSplits((ss) => [...(ss.length === 1 ? [{ ...ss[0], percent: "50" }] : ss), { key: key.current++, accountId: null, percent: String(Math.max(0, 100 - (ss.length === 1 ? 50 : totalPct))) }])}>
                <Plus aria-hidden className="size-4" /> Split by percent
              </Button>
              {splits.length > 1 && <span className={cn("text-sm", Math.abs(totalPct - 100) < 0.001 ? "text-muted" : "font-semibold text-danger")} aria-live="polite">Total {+totalPct.toFixed(2)}%</span>}
            </div>
            {fe("splits") && <p className="text-sm text-danger">{fe("splits")}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Payee (optional)" error={fe("contactId")}>
                <Combobox label="Payee" options={data.payees} value={contactId} onChange={setContactId} placeholder="Choose" />
              </Field>
              <Field label="Memo (optional)"><Input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={200} /></Field>
            </div>
          </>
        )}
        <Checkbox label={action === "exclude" ? "Exclude matching lines automatically, without review" : "Add matching lines to my books automatically, without review"} checked={autoConfirm} onCheckedChange={(v) => setAutoConfirm(v === true)} />
        <p className="-mt-1 pl-6 text-xs text-muted">Leave this off to see each line as a suggestion first.</p>
      </fieldset>

      {error && !["name", "splits", "bankAccountIds", "contactId"].some((f) => error.field?.startsWith(f)) && <Banner tone="danger" title="Rule not saved">{error.message}</Banner>}
      <div className="flex gap-3">
        <Button type="submit" loading={busy}>{initial ? "Save rule" : "Create rule"}</Button>
        <Link href="/banking/rules" className={buttonStyles({ variant: "ghost" })}>Cancel</Link>
      </div>
    </form>
  );
}
