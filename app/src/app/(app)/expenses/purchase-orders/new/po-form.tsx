"use client";
import * as React from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { Amount, Banner, Button, Field, Input, MoneyInput, Select, Textarea, buttonStyles } from "@/components/ui";
import { createPoAction } from "../actions";

export type PoLineValue = { itemId: string; qty: string; rateCents: number | null };
type Product = { id: string; name: string; costCents: number | null; reorderQty: string | null };

export function PoForm({ vendors, products, today, initialVendor, initialLines }: {
  vendors: { id: string; name: string }[]; products: Product[]; today: string; initialVendor: string; initialLines: PoLineValue[];
}) {
  const [vendorId, setVendor] = React.useState(initialVendor);
  const [date, setDate] = React.useState(today);
  const [expected, setExpected] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [lines, setLines] = React.useState<PoLineValue[]>(initialLines.length ? initialLines : [{ itemId: "", qty: "1", rateCents: null }]);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const setLine = (n: number, v: Partial<PoLineValue>) => setLines((ls) => ls.map((l, i) => (i === n ? { ...l, ...v } : l)));
  const total = lines.reduce((s, l) => s + Math.round((Number(l.qty) || 0) * (l.rateCents ?? 0)), 0);
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  if (!products.length) {
    return <Banner tone="info" title="Add a product you buy first">Purchase orders list products. <Link href="/sales/products/new" className="underline underline-offset-2">Add a product</Link> with a cost account, then come back.</Banner>;
  }
  return (
    <form
      aria-label="Purchase order"
      className="flex max-w-4xl flex-col gap-6"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (!vendorId) return setError({ message: "Choose a vendor", field: "vendorId" });
        const ls = lines.filter((l) => l.itemId);
        if (!ls.length) return setError({ message: "Add at least one product", field: "lines" });
        start(async () => {
          const r = await createPoAction({ vendorId, txnDate: date, expectedDate: expected || null, message, lines: ls.map((l) => ({ itemId: l.itemId, qty: l.qty, rateCents: String(l.rateCents ?? 0) })) });
          if (r && !r.ok) setError(r);
        });
      }}
    >
      {error && !["vendorId", "txnDate", "expectedDate"].includes(error.field ?? "") && <Banner tone="danger" title="Not saved">{error.message}</Banner>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Vendor" required error={err("vendorId")}>
          <Select value={vendorId} onChange={(e) => setVendor(e.target.value)}>
            <option value="">Choose a vendor</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </Field>
        <Field label="Order date" required error={err("txnDate")}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="num" /></Field>
        <Field label="Needed by" error={err("expectedDate")}><Input type="date" value={expected} onChange={(e) => setExpected(e.target.value)} className="num" /></Field>
      </div>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm font-semibold">Products</legend>
        {lines.map((l, n) => (
          <div key={n} className="grid items-end gap-2 sm:grid-cols-[1fr_7rem_9rem_7rem_auto]">
            <Field label={`Product ${n + 1}`}>
              <Select value={l.itemId} onChange={(e) => {
                const p = products.find((x) => x.id === e.target.value);
                setLine(n, { itemId: e.target.value, rateCents: p?.costCents ?? l.rateCents, qty: p?.reorderQty ? String(Number(p.reorderQty)) : l.qty });
              }}>
                <option value="">Choose a product</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label={`Quantity ${n + 1}`}><Input inputMode="decimal" value={l.qty} onChange={(e) => setLine(n, { qty: e.target.value })} className="num" /></Field>
            <Field label={`Cost each ${n + 1}`}><MoneyInput value={l.rateCents} onValueChange={(c) => setLine(n, { rateCents: c })} placeholder="0.00" /></Field>
            <p className="pb-2 text-right text-sm num"><Amount cents={Math.round((Number(l.qty) || 0) * (l.rateCents ?? 0))} /></p>
            <Button type="button" variant="ghost" size="sm" aria-label={`Remove product ${n + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, i) => i !== n))}><Trash2 aria-hidden className="size-4" /></Button>
          </div>
        ))}
        <div className="flex items-center justify-between">
          <Button type="button" variant="secondary" size="sm" onClick={() => setLines((ls) => [...ls, { itemId: "", qty: "1", rateCents: null }])}><Plus aria-hidden className="size-4" />Add a product</Button>
          <p className="text-sm font-semibold">Total <Amount cents={total} /></p>
        </div>
      </fieldset>
      <Field label="Message to the vendor (optional)" help="Printed on the order, like delivery instructions."><Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} maxLength={1000} /></Field>
      <div className="flex gap-2">
        <Button type="submit" loading={pending}>Save purchase order</Button>
        <Link href="/expenses/purchase-orders" className={buttonStyles({ variant: "secondary" })}>Cancel</Link>
      </div>
    </form>
  );
}
