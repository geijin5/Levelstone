"use client";
import * as React from "react";
import Link from "next/link";
import { Banner, Button, Checkbox, Field, Input, MoneyInput, Select, Textarea, buttonStyles } from "@/components/ui";
import { saveItemForm } from "../actions";

export type ItemFormValue = {
  itemType: "service" | "non_inventory" | "inventory";
  startQty?: string; startDate?: string; reorderPoint?: string; reorderQty?: string;
  name: string; sku: string;
  sells: boolean; salesDescription: string; priceCents: number | null; incomeAccountId: string;
  buys: boolean; purchaseDescription: string; costCents: number | null; expenseAccountId: string;
  /** sales tax is charged on it (the box shows only with sales tax turned on) */
  taxable?: boolean;
};

const TYPES = [
  { value: "service", label: "Service", hint: "Work you do: hours, a project, a visit" },
  { value: "non_inventory", label: "Non-inventory", hint: "Things you sell but don’t count stock of" },
  { value: "inventory", label: "Inventory", hint: "Products you stock: counted, and costed when sold" },
] as const;

/** S20: a product or service. The price and income account fill in invoice lines. */
export function ItemForm({
  id, initial, incomeAccounts, expenseAccounts, cogsAccountId, today, salesTax = false,
}: {
  id: string | null;
  salesTax?: boolean;
  cogsAccountId?: string;
  today?: string;
  initial: ItemFormValue;
  incomeAccounts: { id: string; name: string }[];
  expenseAccounts: { id: string; name: string }[];
}) {
  const [v, setV] = React.useState({ startQty: "", startDate: today ?? "", ...initial });
  const stocked = v.itemType === "inventory";
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const set = <K extends keyof ItemFormValue>(k: K, val: ItemFormValue[K]) => setV((x) => ({ ...x, [k]: val }));
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  const fields = ["name", "sku", "unitPriceCents", "incomeAccountId", "purchaseCostCents", "expenseAccountId", "itemType", "startQty", "startDate", "reorderPoint", "reorderQty"];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!v.name.trim()) return setError({ message: "Enter a name", field: "name" });
    if (!stocked && !v.sells && !v.buys) return setError({ message: "Tick at least one: you sell it, or you buy it" });
    start(async () => {
      const sells = v.sells || stocked, buys = v.buys || stocked;
      const r = await saveItemForm(id, {
        itemType: v.itemType, name: v.name, sku: v.sku,
        salesDescription: sells ? v.salesDescription : null,
        unitPriceCents: sells && v.priceCents != null ? String(v.priceCents) : null,
        incomeAccountId: sells ? v.incomeAccountId || null : null,
        purchaseDescription: buys ? v.purchaseDescription : null,
        purchaseCostCents: buys && v.costCents != null ? String(v.costCents) : null,
        expenseAccountId: buys ? v.expenseAccountId || null : null,
        startQty: stocked && !id && v.startQty?.trim() ? v.startQty.trim() as unknown as number : null,
        startDate: stocked && !id && v.startQty?.trim() ? v.startDate || null : null,
        reorderPoint: stocked && v.reorderPoint?.trim() ? v.reorderPoint.trim() as unknown as number : null,
        reorderQty: stocked && v.reorderQty?.trim() ? v.reorderQty.trim() as unknown as number : null,
        ...(salesTax ? { taxable: v.taxable ?? true } : {}),
      });
      if (r && !r.ok) setError({ message: r.message, field: r.field });
    });
  }

  return (
    <form onSubmit={submit} noValidate className="flex max-w-2xl flex-col gap-6">
      {error && !fields.includes(error.field ?? "") && <Banner tone="danger" title="This wasn't saved">{error.message}</Banner>}
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Type</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {TYPES.map((t) => (
            <label key={t.value} className="flex cursor-pointer gap-3 rounded-lg border border-border p-3 has-checked:border-accent has-checked:bg-accent-subtle">
              <input type="radio" name="itemType" value={t.value} checked={v.itemType === t.value}
                onChange={() => setV((x) => ({ ...x, itemType: t.value, ...(t.value === "inventory" ? { sells: true, buys: true, expenseAccountId: x.expenseAccountId || cogsAccountId || "" } : {}) }))} className="mt-1 accent-(--ds-color-accent)" />
              <span><span className="block text-sm font-semibold">{t.label}</span><span className="block text-xs text-muted">{t.hint}</span></span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required error={err("name")}><Input value={v.name} onChange={(e) => set("name", e.target.value)} maxLength={100} autoComplete="off" /></Field>
        <Field label="SKU" help="Optional. Your own code for it." error={err("sku")}><Input value={v.sku} onChange={(e) => set("sku", e.target.value)} maxLength={100} autoComplete="off" /></Field>
      </div>

      <fieldset className="flex flex-col gap-4 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-semibold">Selling</legend>
        {!stocked && <label className="flex items-center gap-2 text-sm"><Checkbox checked={v.sells} onCheckedChange={(c) => set("sells", c === true)} />I sell this to customers</label>}
        {(v.sells || stocked) && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Description on sales forms" className="sm:col-span-2"><Textarea value={v.salesDescription} onChange={(e) => set("salesDescription", e.target.value)} maxLength={4000} rows={2} /></Field>
            <Field label="Price" help="Fills in the rate on invoice lines" error={err("unitPriceCents")}><MoneyInput value={v.priceCents} onValueChange={(c) => set("priceCents", c)} placeholder="0.00" /></Field>
            <Field label="Income account" required error={err("incomeAccountId")} help="Sales show up here on your profit and loss">
              <Select value={v.incomeAccountId} onChange={(e) => set("incomeAccountId", e.target.value)}>
                <option value="">Choose an account</option>
                {incomeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
            {salesTax && (
              <label className="flex items-start gap-2 text-sm sm:col-span-2">
                <Checkbox checked={v.taxable ?? true} onCheckedChange={(c) => set("taxable", c === true)} className="mt-0.5" />
                <span>Charge sales tax on it<span className="block text-xs text-muted">Untick for things your state doesn’t tax, such as some services or groceries. You can still change it on a sale.</span></span>
              </label>
            )}
          </div>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-4 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-semibold">Buying</legend>
        {!stocked && <label className="flex items-center gap-2 text-sm"><Checkbox checked={v.buys} onCheckedChange={(c) => set("buys", c === true)} />I buy this from a vendor</label>}
        {(v.buys || stocked) && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Description on purchase forms" className="sm:col-span-2"><Textarea value={v.purchaseDescription} onChange={(e) => set("purchaseDescription", e.target.value)} maxLength={4000} rows={2} /></Field>
            <Field label="Cost" error={err("purchaseCostCents")} help={stocked ? "What you usually pay for one. Fills in purchase lines, and values the starting quantity." : undefined}><MoneyInput value={v.costCents} onValueChange={(c) => set("costCents", c)} placeholder="0.00" /></Field>
            <Field label={stocked ? "Cost account" : "Expense account"} required error={err("expenseAccountId")} help={stocked ? "Where its cost goes when it’s sold, usually Cost of goods sold. Until then it’s in Inventory." : undefined}>
              <Select value={v.expenseAccountId} onChange={(e) => set("expenseAccountId", e.target.value)}>
                <option value="">Choose an account</option>
                {expenseAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
          </div>
        )}
      </fieldset>

      {stocked && (
        <fieldset className="flex flex-col gap-4 rounded-lg border border-border p-4">
          <legend className="px-1 text-sm font-semibold">Stock</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Reorder when down to" help="Optional. You get an email when on hand falls to this." error={err("reorderPoint")}>
              <Input inputMode="decimal" value={v.reorderPoint ?? ""} onChange={(e) => set("reorderPoint", e.target.value)} className="num" />
            </Field>
            <Field label="Usual order quantity" help="Fills in purchase orders for it." error={err("reorderQty")}>
              <Input inputMode="decimal" value={v.reorderQty ?? ""} onChange={(e) => set("reorderQty", e.target.value)} className="num" />
            </Field>
          </div>
          {!id && <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Quantity on hand" help="How many you have now. Leave blank for none." error={err("startQty")}>
              <Input inputMode="decimal" value={v.startQty} onChange={(e) => set("startQty", e.target.value)} className="num" />
            </Field>
            <Field label="As of" error={err("startDate")}><Input type="date" value={v.startDate} onChange={(e) => set("startDate", e.target.value)} className="num" /></Field>
          </div>}
        </fieldset>
      )}

      <div className="flex gap-2">
        <Button type="submit" loading={pending}>Save</Button>
        <Link href="/sales/products" className={buttonStyles({ variant: "secondary" })}>Cancel</Link>
      </div>
    </form>
  );
}
