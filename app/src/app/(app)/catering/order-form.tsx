"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { Banner, Button, Card, Field, Input, Select, Textarea, formatMoney, Checkbox } from "@/components/ui";
import { saveOrderAction } from "./actions";

type Opt = { id: string; name: string };
type Product = Opt & { price_cents: number | null };
type StockOpt = Opt & { unit: string };
export type OrderDraft = {
  customerId: string; locationId: string; title: string; eventDate: string; startTime: string; place: string; guests: string; notes: string; deposit: string; remindCustomer?: boolean;
  lines: { itemId: string; description: string; qty: string; rate: string }[];
  stock: { stockItemId: string; qty: string }[];
};
const blankLine = { itemId: "", description: "", qty: "1", rate: "" };

export function OrderForm({ id, initial, customers, locations, products, stockItems, requestId = null, newCustomer: startNew = null }: {
  id: string | null; initial: OrderDraft; customers: Opt[]; locations: Opt[]; products: Product[]; stockItems: StockOpt[];
  requestId?: string | null; newCustomer?: { name: string; email: string; phone: string } | null;
}) {
  const router = useRouter();
  const [v, setV] = React.useState<OrderDraft>(initial);
  const [newCustomer, setNewCustomer] = React.useState(customers.length === 0 || !!startNew);
  const [nc, setNc] = React.useState(startNew ?? { name: "", email: "", phone: "" });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const set = <K extends keyof OrderDraft>(k: K, val: OrderDraft[K]) => setV((x) => ({ ...x, [k]: val }));
  const total = v.lines.reduce((s, l) => s + Math.round((Number(l.qty) || 0) * Math.round((Number(String(l.rate).replace(/[$,]/g, "")) || 0) * 100)), 0);
  const err = (f: string) => (error?.field === f ? error.message : undefined);

  return (
    <form className="flex flex-col gap-6" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setError(null);
      const r = await saveOrderAction(id, {
        customerId: newCustomer ? null : v.customerId || null, newCustomer: newCustomer ? nc : null,
        locationId: v.locationId || null, title: v.title, eventDate: v.eventDate, startTime: v.startTime, place: v.place, guests: v.guests, notes: v.notes, deposit: v.deposit, remindCustomer: v.remindCustomer ?? true,
        lines: v.lines.filter((l) => l.itemId), stock: v.stock.filter((s) => s.stockItemId && s.qty), requestId,
      });
      setBusy(false);
      if (!r.ok) return setError({ message: r.message, field: r.field });
      router.push(`/catering/${r.data}`);
    }}>
      {requestId && <Banner tone="info" title="From a request on your website. Check the details, add what you’re charging, and save to book it." />}
      {error && !error.field && <Banner tone="danger" title={error.message} />}
      <Card title="The event">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" className="sm:col-span-2" error={err("title")}><Input value={v.title} maxLength={120} onChange={(e) => set("title", e.target.value)} placeholder="Smith birthday party" required /></Field>
          {newCustomer ? (
            <div className="flex flex-col gap-3 sm:col-span-2">
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Customer’s name" error={err("newCustomer.name")}><Input value={nc.name} maxLength={100} onChange={(e) => setNc({ ...nc, name: e.target.value })} required /></Field>
                <Field label="Email (optional)" error={err("newCustomer.email")}><Input type="email" value={nc.email} onChange={(e) => setNc({ ...nc, email: e.target.value })} /></Field>
                <Field label="Phone (optional)"><Input type="tel" value={nc.phone} onChange={(e) => setNc({ ...nc, phone: e.target.value })} /></Field>
              </div>
              {customers.length > 0 && <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => setNewCustomer(false)}>Choose an existing customer</Button>}
            </div>
          ) : (
            <Field label="Customer" error={err("customerId")} className="sm:col-span-2">
              <div className="flex flex-wrap gap-2">
                <Select value={v.customerId} onChange={(e) => set("customerId", e.target.value)} className="min-w-56 flex-1" required>
                  <option value="">Choose a customer</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
                <Button type="button" variant="secondary" onClick={() => setNewCustomer(true)}><Plus aria-hidden className="size-4" />New customer</Button>
              </div>
            </Field>
          )}
          <Field label="Date" error={err("eventDate")}><Input type="date" value={v.eventDate} onChange={(e) => set("eventDate", e.target.value)} required /></Field>
          <Field label="Start time (optional)" error={err("startTime")}><Input type="time" value={v.startTime} onChange={(e) => set("startTime", e.target.value)} /></Field>
          <Field label="Where (optional)" className="sm:col-span-2"><Input value={v.place} maxLength={300} onChange={(e) => set("place", e.target.value)} placeholder="Address, or pick-up at the shop" /></Field>
          <Field label="Guests (optional)" error={err("guests")}><Input type="number" inputMode="numeric" min={1} value={v.guests} onChange={(e) => set("guests", e.target.value)} /></Field>
          {locations.length > 0 && (
            <Field label="Made at" help="The shop whose stock it uses.">
              <Select value={v.locationId} onChange={(e) => set("locationId", e.target.value)}>
                <option value="">No shop</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Notes (optional)" className="sm:col-span-2" help="Flavors, allergies, set-up, who to call on the day.">
            <Textarea value={v.notes} maxLength={4000} rows={3} onChange={(e) => set("notes", e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card title="What you’re charging">
        <div className="flex flex-col gap-3">
          {products.length === 0 && <p className="text-sm text-muted">Add a product or service first, in Sales → Products and services, such as “Catering” or “Ice cream social, per guest”.</p>}
          {v.lines.map((l, i) => (
            <div key={i} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[2fr_2fr_5rem_7rem_auto] sm:items-end sm:border-0 sm:p-0">
              <Field label="Product or service" className={i ? "sm:[&_label]:sr-only" : undefined}>
                <Select value={l.itemId} onChange={(e) => {
                  const p = products.find((x) => x.id === e.target.value);
                  set("lines", v.lines.map((x, k) => (k === i ? { ...x, itemId: e.target.value, rate: x.rate || (p?.price_cents != null ? (p.price_cents / 100).toFixed(2) : "") } : x)));
                }}>
                  <option value="">Choose</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
              </Field>
              <Field label="Description (optional)" className={i ? "sm:[&_label]:sr-only" : undefined}><Input value={l.description} maxLength={300} onChange={(e) => set("lines", v.lines.map((x, k) => (k === i ? { ...x, description: e.target.value } : x)))} /></Field>
              <Field label="Qty" className={i ? "sm:[&_label]:sr-only" : undefined}><Input inputMode="decimal" value={l.qty} onChange={(e) => set("lines", v.lines.map((x, k) => (k === i ? { ...x, qty: e.target.value } : x)))} /></Field>
              <Field label="Price each" className={i ? "sm:[&_label]:sr-only" : undefined}><Input inputMode="decimal" value={l.rate} placeholder="0.00" onChange={(e) => set("lines", v.lines.map((x, k) => (k === i ? { ...x, rate: e.target.value } : x)))} /></Field>
              <Button type="button" variant="ghost" size="sm" aria-label={`Remove line ${i + 1}`} onClick={() => set("lines", v.lines.length > 1 ? v.lines.filter((_, k) => k !== i) : [blankLine])}><X aria-hidden className="size-4" /></Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button type="button" variant="ghost" size="sm" onClick={() => set("lines", [...v.lines, blankLine])}><Plus aria-hidden className="size-4" />Another line</Button>
            <span className="text-sm">Total before tax: <strong>{formatMoney(total)}</strong></span>
          </div>
          <Field label="Deposit to book it (optional)" error={err("deposit")} help="You can send it as an invoice from the order, and it’s taken off the final invoice." className="max-w-56">
            <Input inputMode="decimal" value={v.deposit} placeholder="0.00" onChange={(e) => set("deposit", e.target.value)} />
          </Field>
          <div>
            <Checkbox checked={v.remindCustomer ?? true} onCheckedChange={(c) => set("remindCustomer", c === true)} label="Email the customer a reminder the day before" />
            <p className="ml-7 text-sm text-muted">If they have an email address. Your team hears the day before too, if they’ve turned on catering alerts.</p>
          </div>
        </div>
      </Card>

      <Card title="Stock it takes (optional)">
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">So the shopping list and the order page show if you have enough. Nothing is taken off stock until you use it.</p>
          {stockItems.length === 0 ? <p className="text-sm text-muted">Add stock items in Stock first.</p> : <>
            {v.stock.map((s, i) => {
              const unit = stockItems.find((x) => x.id === s.stockItemId)?.unit;
              return (
                <div key={i} className="flex flex-wrap items-end gap-2">
                  <Field label="Stock item" className="min-w-48 flex-1"><Select value={s.stockItemId} onChange={(e) => set("stock", v.stock.map((x, k) => (k === i ? { ...x, stockItemId: e.target.value } : x)))}>
                    <option value="">Choose</option>
                    {stockItems.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </Select></Field>
                  <Field label={unit ? `How many ${unit}` : "How many"} className="w-36"><Input inputMode="decimal" value={s.qty} onChange={(e) => set("stock", v.stock.map((x, k) => (k === i ? { ...x, qty: e.target.value } : x)))} /></Field>
                  <Button type="button" variant="ghost" size="sm" aria-label={`Remove stock line ${i + 1}`} onClick={() => set("stock", v.stock.filter((_, k) => k !== i))}><X aria-hidden className="size-4" /></Button>
                </div>
              );
            })}
            <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => set("stock", [...v.stock, { stockItemId: "", qty: "" }])}><Plus aria-hidden className="size-4" />Add stock</Button>
          </>}
        </div>
      </Card>

      <div className="flex gap-2">
        <Button type="submit" loading={busy}>{id ? "Save changes" : "Save order"}</Button>
        <Button type="button" variant="ghost" onClick={() => router.back()}>Cancel</Button>
      </div>
    </form>
  );
}
