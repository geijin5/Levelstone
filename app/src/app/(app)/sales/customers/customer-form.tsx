"use client";
import * as React from "react";
import Link from "next/link";
import { Banner, Button, Checkbox, DatePicker, Field, Input, MoneyInput, Select, Textarea, buttonStyles } from "@/components/ui";
import { saveCustomerForm } from "../actions";
import { EXEMPTION_REASONS, type ExemptionReason } from "@/lib/tax-exemption";

export type Address = { line1: string; line2: string; city: string; region: string; postal: string; country: string };
export type CustomerFormValue = {
  displayName: string; companyName: string; givenName: string; familyName: string; emails: string; phone: string;
  billing: Address; shipping: Address; sameAsBilling: boolean; termsId: string; paymentMethodId: string; notes: string;
  /** sales tax: exempt customers carry a reason and, usually, a certificate number */
  exempt: boolean; exemptionReason: ExemptionReason | ""; exemptionDetails: string;
};
export const emptyAddress: Address = { line1: "", line2: "", city: "", region: "", postal: "", country: "" };

export function AddressFields({ legend, value, onChange, disabled }: { legend: string; value: Address; onChange: (a: Address) => void; disabled?: boolean }) {
  const set = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [k]: e.target.value });
  return (
    <fieldset className="grid gap-3 sm:grid-cols-6" disabled={disabled}>
      <legend className="mb-2 text-sm font-semibold">{legend}</legend>
      <Field label="Street" className="sm:col-span-6"><Input value={value.line1} onChange={set("line1")} maxLength={200} autoComplete="off" /></Field>
      <Field label="Apartment, suite, etc." className="sm:col-span-6"><Input value={value.line2} onChange={set("line2")} maxLength={200} autoComplete="off" /></Field>
      <Field label="City" className="sm:col-span-2"><Input value={value.city} onChange={set("city")} maxLength={100} autoComplete="off" /></Field>
      <Field label="State or region" className="sm:col-span-2"><Input value={value.region} onChange={set("region")} maxLength={100} autoComplete="off" /></Field>
      <Field label="ZIP or postal code" className="sm:col-span-2"><Input value={value.postal} onChange={set("postal")} maxLength={20} autoComplete="off" /></Field>
      <Field label="Country" className="sm:col-span-3"><Input value={value.country} onChange={set("country")} maxLength={60} autoComplete="off" /></Field>
    </fieldset>
  );
}

export type Opening = { cents: number | null; asOf: string };

/** new customers and vendors only: what was owed on the day these books start, as an open invoice or bill */
export function OpeningFields({ who, value, onChange, err }: { who: "customer" | "vendor"; value: Opening; onChange: (o: Opening) => void; err: (f: string) => string | undefined }) {
  return (
    <section className="grid gap-4 sm:grid-cols-2" aria-labelledby="opening">
      <h2 id="opening" className="text-base font-semibold sm:col-span-2">Opening balance</h2>
      <p className="text-sm text-muted sm:col-span-2">
        {who === "customer"
          ? "If they already owed you money before these books start, enter it here. It becomes one open invoice you can record payments against."
          : "If you already owed them money before these books start, enter it here. It becomes one open bill you can pay."}{" "}
        It won’t count as this year’s {who === "customer" ? "income" : "expense"}.
      </p>
      <Field label="Amount owed" help="Optional" error={err("openingCents")}>
        <MoneyInput value={value.cents} onValueChange={(cents) => onChange({ ...value, cents })} placeholder="0.00" />
      </Field>
      <Field label="Owed as of" error={err("openingAsOf")}>
        <DatePicker value={value.asOf} onChange={(asOf) => onChange({ ...value, asOf: asOf ?? "" })} />
      </Field>
    </section>
  );
}

/** S18: a customer's details. Only the display name is required; everything else helps invoices go out right. */
export function CustomerForm({
  id, initial, terms, methods, today = "",
}: {
  id: string | null;
  /** company today: the default "owed as of" date for a new customer's opening balance */
  today?: string;
  initial: CustomerFormValue;
  terms: { id: string; name: string }[];
  methods: { id: string; name: string }[];
}) {
  const [v, setV] = React.useState(initial);
  const [opening, setOpening] = React.useState<Opening>({ cents: null, asOf: today });
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const set = <K extends keyof CustomerFormValue>(k: K, val: CustomerFormValue[K]) => setV((x) => ({ ...x, [k]: val }));
  const err = (f: string) => (error?.field === f || error?.field?.startsWith(`${f}.`) ? error.message : undefined);
  // display name follows the person's or company's name until it's typed by hand
  const [nameTouched, setNameTouched] = React.useState(!!id);
  const suggest = (x: CustomerFormValue) => x.companyName.trim() || [x.givenName, x.familyName].map((s) => s.trim()).filter(Boolean).join(" ");
  const setNamePart = (k: "companyName" | "givenName" | "familyName", val: string) =>
    setV((x) => { const next = { ...x, [k]: val }; return nameTouched ? next : { ...next, displayName: suggest(next) }; });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!v.displayName.trim()) return setError({ message: "Enter a display name", field: "displayName" });
    if (v.exempt && !v.exemptionReason) return setError({ message: "Choose why this customer is exempt", field: "taxExemptionReason" });
    if (opening.cents && !opening.asOf) return setError({ message: "Enter the date it was owed as of", field: "openingAsOf" });
    start(async () => {
      const r = await saveCustomerForm(id, {
        displayName: v.displayName, companyName: v.companyName, givenName: v.givenName, familyName: v.familyName,
        emails: v.emails, phone: v.phone, billingAddress: v.billing, shippingAddress: v.sameAsBilling ? v.billing : v.shipping,
        termsId: v.termsId || null, paymentMethodId: v.paymentMethodId || null, notes: v.notes,
        taxable: !v.exempt, taxExemptionReason: v.exempt ? v.exemptionReason || null : null, taxExemptionDetails: v.exempt ? v.exemptionDetails : null,
      }, !id && opening.cents ? { amountCents: opening.cents, asOf: opening.asOf } : null);
      if (r && !r.ok) setError({ message: r.message, field: r.field });
    });
  }

  const known = ["displayName", "emails", "phone", "companyName", "givenName", "familyName", "notes", "taxExemptionReason", "taxExemptionDetails", "openingCents", "openingAsOf"];
  return (
    <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-8">
      {error && !known.some((k) => err(k)) && <Banner tone="danger" title="This customer wasn't saved">{error.message}</Banner>}

      <section className="grid gap-4 sm:grid-cols-2" aria-labelledby="who">
        <h2 id="who" className="text-base font-semibold sm:col-span-2">Who they are</h2>
        <Field label="First name" error={err("givenName")}><Input value={v.givenName} onChange={(e) => setNamePart("givenName", e.target.value)} maxLength={100} autoComplete="off" /></Field>
        <Field label="Last name" error={err("familyName")}><Input value={v.familyName} onChange={(e) => setNamePart("familyName", e.target.value)} maxLength={100} autoComplete="off" /></Field>
        <Field label="Company" error={err("companyName")}><Input value={v.companyName} onChange={(e) => setNamePart("companyName", e.target.value)} maxLength={200} autoComplete="off" /></Field>
        <Field label="Display name" required error={err("displayName")} help="How they appear in lists and on invoices. Must be unique.">
          <Input value={v.displayName} onChange={(e) => { setNameTouched(true); set("displayName", e.target.value); }} maxLength={200} autoComplete="off" />
        </Field>
        <Field label="Email" error={err("emails")} help="Invoices go here. Separate several with commas.">
          <Input type="text" inputMode="email" value={v.emails} onChange={(e) => set("emails", e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Phone" error={err("phone")}><Input type="tel" value={v.phone} onChange={(e) => set("phone", e.target.value)} maxLength={40} autoComplete="off" /></Field>
      </section>

      <section className="flex flex-col gap-6" aria-label="Addresses">
        <AddressFields legend="Billing address" value={v.billing} onChange={(a) => set("billing", a)} />
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={v.sameAsBilling} onCheckedChange={(c) => set("sameAsBilling", c === true)} />
          Ship to the billing address
        </label>
        {!v.sameAsBilling && <AddressFields legend="Shipping address" value={v.shipping} onChange={(a) => set("shipping", a)} />}
      </section>

      <section className="grid gap-4 sm:grid-cols-2" aria-labelledby="pay">
        <h2 id="pay" className="text-base font-semibold sm:col-span-2">Payments</h2>
        <Field label="Terms" help="Used for the due date on their new invoices">
          <Select value={v.termsId} onChange={(e) => set("termsId", e.target.value)}>
            <option value="">Your default</option>
            {terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>
        <Field label="Usual payment method">
          <Select value={v.paymentMethodId} onChange={(e) => set("paymentMethodId", e.target.value)}>
            <option value="">None</option>
            {methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
        </Field>
        <Field label="Notes" help="Only people in your books see these" error={err("notes")} className="sm:col-span-2">
          <Textarea value={v.notes} onChange={(e) => set("notes", e.target.value)} maxLength={4000} rows={3} />
        </Field>
      </section>

      <section className="grid gap-4 sm:grid-cols-2" aria-labelledby="tax">
        <h2 id="tax" className="text-base font-semibold sm:col-span-2">Sales tax</h2>
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <Checkbox checked={v.exempt} onCheckedChange={(c) => set("exempt", c === true)} className="mt-0.5" />
          <span>This customer doesn’t pay sales tax<span className="block text-xs text-muted">Keep their exemption certificate on file. Sales tax will leave their invoices out.</span></span>
        </label>
        {v.exempt && (
          <>
            <Field label="Why they’re exempt" required error={err("taxExemptionReason")}>
              <Select value={v.exemptionReason} onChange={(e) => set("exemptionReason", e.target.value as ExemptionReason | "")}>
                <option value="">Choose a reason</option>
                {(Object.keys(EXEMPTION_REASONS) as ExemptionReason[]).map((k) => <option key={k} value={k}>{EXEMPTION_REASONS[k]}</option>)}
              </Select>
            </Field>
            <Field label="Certificate or permit number" help="Optional" error={err("taxExemptionDetails")}>
              <Input value={v.exemptionDetails} onChange={(e) => set("exemptionDetails", e.target.value)} maxLength={100} autoComplete="off" />
            </Field>
          </>
        )}
      </section>

      {!id && <OpeningFields who="customer" value={opening} onChange={setOpening} err={err} />}

      <div className="sticky bottom-0 -mx-4 flex gap-2 border-t border-border bg-bg px-4 py-3 lg:-mx-8 lg:px-8">
        <Button type="submit" loading={pending}>Save</Button>
        <Link href={id ? `/sales/customers/${id}` : "/sales/customers"} className={buttonStyles({ variant: "secondary" })}>Cancel</Link>
      </div>
    </form>
  );
}
