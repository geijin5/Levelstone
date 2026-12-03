"use client";
import * as React from "react";
import Link from "next/link";
import { Banner, Button, Checkbox, DatePicker, Field, Input, MoneyInput, Select, Textarea, buttonStyles } from "@/components/ui";
import type { AccountType } from "@/lib/services/lists";
import { saveAccount } from "../actions";

type Parent = { id: string; name: string; account_type: AccountType };
export type AccountFormValue = { name: string; number: string; accountType: AccountType | ""; detailType: string; parentId: string; description: string };

const NO_OPENING = new Set<string>(["income", "other_income", "cost_of_goods_sold", "expense", "other_expense", "accounts_receivable", "accounts_payable"]);

/** S14: create or edit an account. Type first, then detail type, then the rest. */
export function AccountForm({
  id, initial, groups, detailTypes, parents, lockedType, today,
}: {
  id: string | null;
  initial: AccountFormValue;
  groups: { label: string; types: { value: AccountType; label: string }[] }[];
  detailTypes: Record<AccountType, string[]>;
  parents: Parent[];
  /** why the type can't change, if it can't */
  lockedType: string | null;
  today: string;
}) {
  const [v, setV] = React.useState(initial);
  const [opening, setOpening] = React.useState<number | null>(null);
  const [openingNegative, setOpeningNegative] = React.useState(false);
  const [openingDate, setOpeningDate] = React.useState<string | null>(today);
  const [closingPassword, setClosingPassword] = React.useState("");
  const [needsPassword, setNeedsPassword] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const set = <K extends keyof AccountFormValue>(k: K, val: AccountFormValue[K]) => setV((x) => ({ ...x, [k]: val }));
  const fieldError = (f: string) => (error?.field === f ? error.message : undefined);

  const type = v.accountType;
  const details = type ? detailTypes[type] : [];
  const sameTypeParents = parents.filter((p) => p.account_type === type && p.id !== id);
  const showOpening = !id && type && !NO_OPENING.has(type);

  function chooseType(t: AccountType | "") {
    setV((x) => ({ ...x, accountType: t, detailType: t ? detailTypes[t][0] : "", parentId: "" }));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!v.accountType) return setError({ message: "Choose an account type", field: "accountType" });
    if (!v.name.trim()) return setError({ message: "Enter a name", field: "name" });
    start(async () => {
      const r = await saveAccount(
        id,
        {
          name: v.name, number: v.number, accountType: v.accountType as AccountType, detailType: v.detailType,
          parentId: v.parentId || null, description: v.description,
          openingBalanceCents: showOpening && opening ? (openingNegative ? -opening : opening) : 0,
          openingDate: showOpening && opening ? openingDate ?? undefined : undefined,
        },
        needsPassword ? closingPassword : null,
      );
      if (r && !r.ok) {
        if (r.field === "closingPassword") setNeedsPassword(true);
        setError({ message: r.message, field: r.field });
      }
    });
  }

  return (
    <form onSubmit={submit} noValidate className="flex max-w-2xl flex-col gap-5">
      {error && !error.field && <Banner tone="danger" title="This account wasn't saved">{error.message}</Banner>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Account type" required error={fieldError("accountType")} help={lockedType ?? undefined}>
          <Select value={type} onChange={(e) => chooseType(e.target.value as AccountType | "")} disabled={!!lockedType}>
            <option value="">Choose a type</option>
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </optgroup>
            ))}
          </Select>
        </Field>
        <Field label="Detail type" required error={fieldError("detailType")} help="Helps you and your accountant tell similar accounts apart.">
          <Select value={v.detailType} onChange={(e) => set("detailType", e.target.value)} disabled={!type}>
            {!type && <option value="">Choose a type first</option>}
            {details.map((d) => <option key={d} value={d}>{d}</option>)}
            {type && v.detailType && !details.includes(v.detailType) && <option value={v.detailType}>{v.detailType}</option>}
          </Select>
        </Field>
        <Field label="Name" required error={fieldError("name")}>
          <Input value={v.name} onChange={(e) => set("name", e.target.value)} maxLength={100} autoComplete="off" />
        </Field>
        <Field label="Number" error={fieldError("number")} help="Optional. Sorts the account in lists.">
          <Input value={v.number} onChange={(e) => set("number", e.target.value)} maxLength={20} inputMode="numeric" autoComplete="off" className="num" />
        </Field>
        <Field label="Sub-account of" error={fieldError("parentId")} help={type ? "Its balance rolls up into the parent's." : "Choose a type first."} className="sm:col-span-2">
          <Select value={v.parentId} onChange={(e) => set("parentId", e.target.value)} disabled={!type}>
            <option value="">None: a top-level account</option>
            {sameTypeParents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <Textarea value={v.description} onChange={(e) => set("description", e.target.value)} maxLength={500} rows={2} />
        </Field>
      </div>

      {showOpening && (
        <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2">
          <legend className="px-1 text-sm font-semibold">Opening balance</legend>
          <p className="text-sm text-muted sm:col-span-2">If this account had money in it (or owed money) before you started these books, enter the balance from that day. It’s balanced against Opening balance equity.</p>
          <Field label="Balance" error={fieldError("openingBalanceCents")}>
            <MoneyInput value={opening} onValueChange={setOpening} placeholder="0.00" />
          </Field>
          <Field label="As of" error={fieldError("openingDate")}>
            <DatePicker value={openingDate} onChange={setOpeningDate} />
          </Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <Checkbox checked={openingNegative} onCheckedChange={(c) => setOpeningNegative(c === true)} />
            The balance was negative (an overdrawn account, for example)
          </label>
        </fieldset>
      )}

      {needsPassword && (
        <Field label="Closing password" error={fieldError("closingPassword")} className="max-w-xs">
          <Input type="password" autoComplete="off" value={closingPassword} onChange={(e) => setClosingPassword(e.target.value)} />
        </Field>
      )}

      <div className="flex gap-2">
        <Button type="submit" loading={pending}>Save</Button>
        <Link href="/accounting/accounts" className={buttonStyles({ variant: "secondary" })}>Cancel</Link>
      </div>
    </form>
  );
}
