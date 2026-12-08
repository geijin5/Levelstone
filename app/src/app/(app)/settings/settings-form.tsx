"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Banner, Button, DatePicker, Field, Input, Select, SettingsSection, formatDate, useToast,
} from "@/components/ui";
import type { CompanySettings } from "@/lib/services/accounting";
import { MONTHS, ZONES } from "@/lib/util/calendar";
import { saveAdvanced, saveClosing, saveCompanyInfo } from "../accounting/actions";
import { LogoUpload } from "@/components/app/logo-upload";

type Section = "company" | "logo" | "contact" | "advanced" | "closing" | null;
type Err = { message: string; field?: string } | null;

/** S43: read view per section with Edit; one section open at a time */
export function SettingsForm({ s, logoUrl, entityTypes, hasPassword, canEdit }: { s: CompanySettings; logoUrl: string | null; entityTypes: Record<string, string>; hasPassword: boolean; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = React.useState<Section>(null);
  const [error, setError] = React.useState<Err>(null);
  const [pending, start] = React.useTransition();
  const edit = (sec: Section) => () => { if (canEdit) { setOpen(sec); setError(null); } };
  const fe = (f: string) => (error?.field === f ? error.message : undefined);

  function run(fn: () => Promise<{ ok: boolean; message?: string; field?: string } | undefined>, title: string) {
    setError(null);
    start(async () => {
      const r = await fn();
      if (r && !r.ok) return setError({ message: r.message ?? "Not saved", field: r.field });
      setOpen(null);
      toast({ tone: "success", title });
      router.refresh();
    });
  }

  // company
  const [name, setName] = React.useState(s.name);
  const [legal, setLegal] = React.useState(s.legal_name ?? "");
  const [ein, setEin] = React.useState(s.ein ?? "");
  const [entity, setEntity] = React.useState<string>(s.entity_type ?? "");
  const [industry, setIndustry] = React.useState(s.industry ?? "");
  // contact
  const [email, setEmail] = React.useState(s.settings.email ?? "");
  const [phone, setPhone] = React.useState(s.settings.phone ?? "");
  const [addr, setAddr] = React.useState<Record<string, string>>(s.address ?? {});
  // advanced
  const [fiscal, setFiscal] = React.useState(String(s.fiscal_year_start_month));
  const [method, setMethod] = React.useState(s.accounting_method);
  const [tz, setTz] = React.useState(s.timezone);
  // closing
  const [closeOn, setCloseOn] = React.useState<boolean>(!!s.closing_date);
  const [closingDate, setClosingDate] = React.useState<string | null>(s.closing_date);
  const [pw, setPw] = React.useState("");

  const actions = (onSave: () => void) => (
    <div className="flex gap-2 pt-2">
      <Button onClick={onSave} loading={pending}>Save</Button>
      <Button variant="secondary" onClick={() => { setOpen(null); setError(null); }}>Cancel</Button>
    </div>
  );
  const err = error && !error.field ? <Banner tone="danger" title="Not saved">{error.message}</Banner> : null;
  const companyInfo = () => ({ name, legalName: legal, ein, entityType: (entity || null) as never, industry, email, phone, address: addr });
  const addressLines = [addr.line1, addr.line2, [addr.city, addr.region, addr.postal].filter(Boolean).join(", "), addr.country].filter(Boolean);

  return (
    <div className="flex max-w-4xl flex-col">
      {!canEdit && <Banner tone="info" title="Only an admin can change these settings">You can see them, but not edit them.</Banner>}

      <SettingsSection
        title="Company"
        editing={open === "company"}
        onEdit={edit("company")}
        read={<dl className="grid gap-1 sm:grid-cols-[max-content_1fr] sm:gap-x-6">
          <dt className="text-muted">Name</dt><dd className="wrap-anywhere">{s.name}</dd>
          <dt className="text-muted">Legal name</dt><dd>{s.legal_name || "Same as the name"}</dd>
          <dt className="text-muted">EIN</dt><dd className="num">{s.ein || "Not set"}</dd>
          <dt className="text-muted">Business type</dt><dd>{s.entity_type ? entityTypes[s.entity_type] : "Not set"}</dd>
          <dt className="text-muted">Industry</dt><dd>{s.industry || "Not set"}</dd>
        </dl>}
        edit={<div className="grid gap-4 sm:grid-cols-2">
          {err}
          <Field label="Business name" required error={fe("name")}><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></Field>
          <Field label="Legal name" help="If it differs, for tax forms." error={fe("legalName")}><Input value={legal} onChange={(e) => setLegal(e.target.value)} maxLength={150} /></Field>
          <Field label="EIN" help="9 digits, like 12-3456789." error={fe("ein")}><Input value={ein} onChange={(e) => setEin(e.target.value)} maxLength={10} inputMode="numeric" className="num" /></Field>
          <Field label="Business type" error={fe("entityType")}>
            <Select value={entity} onChange={(e) => setEntity(e.target.value)}>
              <option value="">Not set</option>
              {Object.entries(entityTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Industry" error={fe("industry")} className="sm:col-span-2"><Input value={industry} onChange={(e) => setIndustry(e.target.value)} maxLength={100} /></Field>
          <div className="sm:col-span-2">{actions(() => run(() => saveCompanyInfo(companyInfo()), "Company details saved"))}</div>
        </div>}
      />

      <SettingsSection
        title="Logo"
        editing={open === "logo"}
        onEdit={edit("logo")}
        read={logoUrl
          ? <div className="flex flex-col gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL; nothing for the image optimizer to do */}
              <img src={logoUrl} alt="Your logo" className="block h-auto max-h-16 w-auto max-w-[200px]" />
              <p className="text-muted">On your invoice emails, PDFs and the page customers open to pay.</p>
            </div>
          : <p className="text-muted">None yet. Add one and it goes on your invoice emails, PDFs and the page customers open to pay.</p>}
        edit={<LogoUpload logoUrl={logoUrl} onDone={() => setOpen(null)} onCancel={() => setOpen(null)} />}
      />

      <SettingsSection
        title="Contact details"
        editing={open === "contact"}
        onEdit={edit("contact")}
        read={<dl className="grid gap-1 sm:grid-cols-[max-content_1fr] sm:gap-x-6">
          <dt className="text-muted">Email</dt><dd className="break-all">{s.settings.email || "Not set"}</dd>
          <dt className="text-muted">Phone</dt><dd>{s.settings.phone || "Not set"}</dd>
          <dt className="text-muted">Address</dt><dd>{addressLines.length ? addressLines.map((l, i) => <div key={i}>{l}</div>) : "Not set"}</dd>
        </dl>}
        edit={<div className="grid gap-4 sm:grid-cols-2">
          {err}
          <Field label="Email customers see" error={fe("email")}><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} /></Field>
          <Field label="Phone" error={fe("phone")}><Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} /></Field>
          <Field label="Street address" className="sm:col-span-2"><Input value={addr.line1 ?? ""} onChange={(e) => setAddr({ ...addr, line1: e.target.value })} maxLength={200} autoComplete="address-line1" /></Field>
          <Field label="Address line 2" className="sm:col-span-2"><Input value={addr.line2 ?? ""} onChange={(e) => setAddr({ ...addr, line2: e.target.value })} maxLength={200} autoComplete="address-line2" /></Field>
          <Field label="City"><Input value={addr.city ?? ""} onChange={(e) => setAddr({ ...addr, city: e.target.value })} maxLength={100} autoComplete="address-level2" /></Field>
          <Field label="State or region"><Input value={addr.region ?? ""} onChange={(e) => setAddr({ ...addr, region: e.target.value })} maxLength={100} autoComplete="address-level1" /></Field>
          <Field label="ZIP or postal code"><Input value={addr.postal ?? ""} onChange={(e) => setAddr({ ...addr, postal: e.target.value })} maxLength={20} autoComplete="postal-code" /></Field>
          <Field label="Country"><Input value={addr.country ?? ""} onChange={(e) => setAddr({ ...addr, country: e.target.value })} maxLength={60} autoComplete="country-name" /></Field>
          <div className="sm:col-span-2">{actions(() => run(() => saveCompanyInfo(companyInfo()), "Contact details saved"))}</div>
        </div>}
      />

      <SettingsSection
        title="Accounting"
        editing={open === "advanced"}
        onEdit={edit("advanced")}
        read={<dl className="grid gap-1 sm:grid-cols-[max-content_1fr] sm:gap-x-6">
          <dt className="text-muted">Fiscal year starts</dt><dd>{MONTHS[s.fiscal_year_start_month - 1]}</dd>
          <dt className="text-muted">Default report basis</dt><dd>{s.accounting_method === "cash" ? "Cash" : "Accrual"}</dd>
          <dt className="text-muted">Time zone</dt><dd>{s.timezone.replace(/_/g, " ")}</dd>
        </dl>}
        edit={<div className="grid gap-4 sm:grid-cols-2">
          {err}
          <Field label="Fiscal year starts in">
            <Select value={fiscal} onChange={(e) => setFiscal(e.target.value)}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select>
          </Field>
          <Field label="Default report basis" help="Reports use accrual today; cash basis reports are coming.">
            <Select value={method} onChange={(e) => setMethod(e.target.value as "accrual" | "cash")}><option value="accrual">Accrual</option><option value="cash">Cash</option></Select>
          </Field>
          <Field label="Time zone" help="Decides what “today” is for due dates and reports." error={fe("timezone")}>
            <Select value={tz} onChange={(e) => setTz(e.target.value)}>
              {(ZONES.includes(tz) ? ZONES : [tz, ...ZONES]).map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
            </Select>
          </Field>
          <div className="sm:col-span-2">{actions(() => run(() => saveAdvanced({ fiscalYearStartMonth: Number(fiscal), accountingMethod: method, timezone: tz }), "Accounting settings saved"))}</div>
        </div>}
      />

      <SettingsSection
        title="Close the books"
        editing={open === "closing"}
        onEdit={edit("closing")}
        read={s.closing_date
          ? <p>Closed through <span className="num font-semibold">{formatDate(s.closing_date)}</span>. {hasPassword ? "Changes on or before that date need the closing password." : "Nobody can change anything on or before that date."}</p>
          : <p className="text-muted">Open. Once you’ve filed taxes for a period, close it so nothing in it changes by accident.</p>}
        edit={<div className="flex flex-col gap-4">
          {err}
          <Field label="Books are">
            <Select value={closeOn ? "closed" : "open"} onChange={(e) => setCloseOn(e.target.value === "closed")}>
              <option value="open">Open</option>
              <option value="closed">Closed through a date</option>
            </Select>
          </Field>
          {closeOn && <>
            <Field label="Closing date" required error={fe("closingDate")} help="Nothing dated on or before this can be added, changed, voided or deleted without the password."><DatePicker value={closingDate} onChange={setClosingDate} /></Field>
            <Field label={hasPassword ? "New closing password" : "Closing password"} error={fe("password")} help={hasPassword ? "Leave blank to keep the current one." : "Anyone with it can still change the closed period, and the audit log records when they do. Leave blank to lock it completely."}>
              <Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} maxLength={200} />
            </Field>
          </>}
          {actions(() => {
            if (closeOn && !closingDate) return setError({ message: "Choose the closing date", field: "closingDate" });
            run(() => saveClosing({ closingDate: closeOn ? closingDate : null, password: closeOn ? pw : undefined }), closeOn ? "Books closed" : "Books reopened");
            setPw("");
          })}
        </div>}
      />
    </div>
  );
}
