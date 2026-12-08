"use client";
import * as React from "react";
import Link from "next/link";
import { Banner, Button, Checkbox, Field, Input, Select, Textarea, buttonStyles } from "@/components/ui";
import { AddressFields, OpeningFields, type Address, type Opening } from "../../sales/customers/customer-form";
import { saveVendorForm } from "../actions";

export type VendorFormValue = {
  displayName: string; companyName: string; givenName: string; familyName: string; emails: string; phone: string;
  address: Address; termsId: string; accountNo: string; track1099: boolean; notes: string;
};

/**
 * S29 edit: who you buy from. Only the display name is required. The tax ID is write-only: the
 * form never receives the stored one, only its last four digits, and a blank field keeps it.
 */
export function VendorForm({ id, initial, terms, taxIdMasked, today = "" }: { id: string | null; initial: VendorFormValue; terms: { id: string; name: string }[]; taxIdMasked: string | null; today?: string }) {
  const [v, setV] = React.useState(initial);
  const [opening, setOpening] = React.useState<Opening>({ cents: null, asOf: today });
  const [taxId, setTaxId] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const set = <K extends keyof VendorFormValue>(k: K, val: VendorFormValue[K]) => setV((x) => ({ ...x, [k]: val }));
  const err = (f: string) => (error?.field === f || error?.field?.startsWith(`${f}.`) ? error.message : undefined);
  const [nameTouched, setNameTouched] = React.useState(!!id);
  const suggest = (x: VendorFormValue) => x.companyName.trim() || [x.givenName, x.familyName].map((s) => s.trim()).filter(Boolean).join(" ");
  const setNamePart = (k: "companyName" | "givenName" | "familyName", val: string) =>
    setV((x) => { const next = { ...x, [k]: val }; return nameTouched ? next : { ...next, displayName: suggest(next) }; });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!v.displayName.trim()) return setError({ message: "Enter a display name", field: "displayName" });
    if (opening.cents && !opening.asOf) return setError({ message: "Enter the date it was owed as of", field: "openingAsOf" });
    start(async () => {
      const r = await saveVendorForm(id, {
        displayName: v.displayName, companyName: v.companyName, givenName: v.givenName, familyName: v.familyName, emails: v.emails, phone: v.phone,
        address: v.address, termsId: v.termsId || null, accountNo: v.accountNo, track1099: v.track1099, taxId: taxId.trim() || null, notes: v.notes,
      }, !id && opening.cents ? { amountCents: opening.cents, asOf: opening.asOf } : null);
      if (r && !r.ok) setError({ message: r.message, field: r.field });
    });
  }

  const known = ["displayName", "emails", "phone", "companyName", "givenName", "familyName", "notes", "taxId", "accountNo", "openingCents", "openingAsOf"];
  return (
    <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-8">
      {error && !known.some((k) => err(k)) && <Banner tone="danger" title="This vendor wasn't saved">{error.message}</Banner>}

      <section className="grid gap-4 sm:grid-cols-2" aria-labelledby="who">
        <h2 id="who" className="text-base font-semibold sm:col-span-2">Who they are</h2>
        <Field label="Company" error={err("companyName")}><Input value={v.companyName} onChange={(e) => setNamePart("companyName", e.target.value)} maxLength={200} autoComplete="off" /></Field>
        <Field label="Display name" required error={err("displayName")} help="How they appear in lists and on checks. Must be unique.">
          <Input value={v.displayName} onChange={(e) => { setNameTouched(true); set("displayName", e.target.value); }} maxLength={200} autoComplete="off" />
        </Field>
        <Field label="Contact first name" error={err("givenName")}><Input value={v.givenName} onChange={(e) => setNamePart("givenName", e.target.value)} maxLength={100} autoComplete="off" /></Field>
        <Field label="Contact last name" error={err("familyName")}><Input value={v.familyName} onChange={(e) => setNamePart("familyName", e.target.value)} maxLength={100} autoComplete="off" /></Field>
        <Field label="Email" error={err("emails")} help="Separate several with commas"><Input type="text" inputMode="email" value={v.emails} onChange={(e) => set("emails", e.target.value)} autoComplete="off" /></Field>
        <Field label="Phone" error={err("phone")}><Input type="tel" value={v.phone} onChange={(e) => set("phone", e.target.value)} maxLength={40} autoComplete="off" /></Field>
      </section>

      <AddressFields legend="Mailing address" value={v.address} onChange={(a) => set("address", a)} />

      <section className="grid gap-4 sm:grid-cols-2" aria-labelledby="pay">
        <h2 id="pay" className="text-base font-semibold sm:col-span-2">Paying them</h2>
        <Field label="Terms" help="Sets the due date on their new bills">
          <Select value={v.termsId} onChange={(e) => set("termsId", e.target.value)}>
            <option value="">Your default</option>
            {terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>
        <Field label="Your account number with them" error={err("accountNo")} help="Printed on checks you send them">
          <Input value={v.accountNo} onChange={(e) => set("accountNo", e.target.value)} maxLength={40} autoComplete="off" />
        </Field>
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <Checkbox checked={v.track1099} onCheckedChange={(c) => set("track1099", c === true)} className="mt-0.5" />
          <span>Track payments for a 1099<span className="block text-xs text-muted">For contractors you pay $2,000 or more in a year ($600 before 2026). See Vendors, 1099 summary.</span></span>
        </label>
        {v.track1099 && (
          <Field
            label="Tax ID (SSN or EIN)"
            error={err("taxId")}
            help={taxIdMasked ? `On file: ${taxIdMasked}. Leave blank to keep it.` : "Stored encrypted. Only the last 4 digits are ever shown."}
          >
            <Input value={taxId} onChange={(e) => setTaxId(e.target.value)} inputMode="numeric" maxLength={20} autoComplete="off" placeholder={taxIdMasked ?? "12-3456789"} />
          </Field>
        )}
        <Field label="Notes" help="Only people in your books see these" error={err("notes")} className="sm:col-span-2">
          <Textarea value={v.notes} onChange={(e) => set("notes", e.target.value)} maxLength={4000} rows={3} />
        </Field>
      </section>

      {!id && <OpeningFields who="vendor" value={opening} onChange={setOpening} err={err} />}

      <div className="sticky bottom-0 -mx-4 flex gap-2 border-t border-border bg-bg px-4 py-3 lg:-mx-8 lg:px-8">
        <Button type="submit" loading={pending}>Save</Button>
        <Link href={id ? `/expenses/vendors/${id}` : "/expenses/vendors"} className={buttonStyles({ variant: "secondary" })}>Cancel</Link>
      </div>
    </form>
  );
}
