"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Checkbox, Field, Input, Select, useToast } from "@/components/ui";
import type { ActionResult } from "@/lib/actions/result";
import type { AgencyRow, Frequency, TaxCodeRow } from "@/lib/services/sales-tax";
import { saveAgencyAction, saveCodeAction, saveRateAction, saveSalesTaxSettingsAction, setTaxActiveAction } from "../actions";

const FREQ: Record<Frequency, string> = { monthly: "Monthly", quarterly: "Quarterly", semiannual: "Twice a year", annual: "Yearly" };

function useSave() {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  function run<T>(act: () => Promise<ActionResult<T>>, title: string, after?: (data: T | undefined) => void | Promise<void>) {
    setError(null);
    start(async () => {
      const r = await act();
      if (!r.ok) return setError(r);
      await after?.(r.data);
      toast({ tone: "success", title });
      router.refresh();
    });
  }
  return { run, pending, error, setError, err: (f: string) => (error?.field === f ? error.message : undefined) };
}

const Problem = ({ error, fields }: { error: { message: string; field?: string } | null; fields: string[] }) =>
  error && !fields.includes(error.field ?? "") ? <Banner tone="danger" title="Not saved">{error.message}</Banner> : null;

/** on or off, the usual rate, and whether shipping is taxed */
export function TaxSettings({ initial, codes, canManage }: { initial: { enabled: boolean; defaultCodeId: string | null; taxShipping: boolean }; codes: { id: string; name: string; percent: string }[]; canManage: boolean }) {
  const [enabled, setEnabled] = React.useState(initial.enabled);
  const [def, setDef] = React.useState(initial.defaultCodeId ?? codes[0]?.id ?? "");
  const [ship, setShip] = React.useState(initial.taxShipping);
  const s = useSave();
  const changed = enabled !== initial.enabled || (def || null) !== initial.defaultCodeId || ship !== initial.taxShipping;
  return (
    <form className="flex flex-col gap-4 text-sm" noValidate onSubmit={(e) => {
      e.preventDefault();
      s.run(() => saveSalesTaxSettingsAction({ enabled, defaultCodeId: def || null, taxShipping: ship }), enabled ? "Sales tax is on" : "Sales tax is off");
    }}>
      <Problem error={s.error} fields={["defaultCodeId"]} />
      <label className="flex items-start gap-2">
        <Checkbox checked={enabled} onCheckedChange={(c) => setEnabled(c === true)} disabled={!canManage} className="mt-0.5" />
        <span>Charge sales tax on invoices, sales receipts and estimates<span className="block text-xs text-muted">Sales tax collected is money you owe the agency, so it goes to a liability account, not income.</span></span>
      </label>
      {enabled && (
        <>
          <Field label="Usual rate" help="New sales start with this. You can change it on each sale." error={s.err("defaultCodeId")} className="max-w-sm">
            <Select value={def} onChange={(e) => setDef(e.target.value)} disabled={!canManage}>
              <option value="">None: choose on each sale</option>
              {codes.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.percent}%)</option>)}
            </Select>
          </Field>
          <label className="flex items-start gap-2">
            <Checkbox checked={ship} onCheckedChange={(c) => setShip(c === true)} disabled={!canManage} className="mt-0.5" />
            <span>Charge tax on shipping too<span className="block text-xs text-muted">Some states tax delivery charges; many don’t when they’re shown separately. Check your state’s rules.</span></span>
          </label>
        </>
      )}
      {canManage
        ? <div><Button type="submit" loading={s.pending} disabled={!changed}>Save</Button></div>
        : <p className="text-xs text-muted">Only an admin can turn sales tax on or off.</p>}
    </form>
  );
}

/** a new agency and its first rate, in one go */
export function AddAgency({ today, first }: { today: string; first: boolean }) {
  const [open, setOpen] = React.useState(first);
  const [name, setName] = React.useState("");
  const [freq, setFreq] = React.useState<Frequency>("quarterly");
  const [start, setStart] = React.useState(`${today.slice(0, 4)}-01-01`);
  const [rateName, setRateName] = React.useState("");
  const [percent, setPercent] = React.useState("");
  const s = useSave();
  if (!open) return <div><Button variant="secondary" onClick={() => setOpen(true)}>Add an agency</Button></div>;
  return (
    <form aria-label="Add an agency" noValidate className="flex flex-col gap-4" onSubmit={(e) => {
      e.preventDefault();
      if (!name.trim()) return s.setError({ message: "Enter the agency’s name", field: "name" });
      if (!percent.trim()) return s.setError({ message: "Enter the rate, like 6 or 7.25", field: "percent" });
      s.run(() => saveAgencyAction(null, { name, frequency: freq, startDate: start }), `${name.trim()} added`, async (d) => {
        const r = await saveRateAction(null, { agencyId: d!.id, name: rateName.trim() || name.trim(), percent });
        if (!r.ok) s.setError({ message: `${name.trim()} was added, but its rate wasn’t: ${r.message} Add the rate under the agency.` });
        setOpen(false); setName(""); setRateName(""); setPercent("");
      });
    }}>
      <Problem error={s.error} fields={["name", "percent", "startDate", "frequency"]} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Agency" required error={s.err("name")} help="Who you file and pay with, like “Colorado Department of Revenue”">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="off" />
        </Field>
        <Field label="How often you file" required error={s.err("frequency")}>
          <Select value={freq} onChange={(e) => setFreq(e.target.value as Frequency)}>{Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <Field label="Collecting since" required error={s.err("startDate")} help="When you started charging this tax; filing periods count from here">
          <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="num" />
        </Field>
        <div className="grid grid-cols-[1fr_7rem] gap-3">
          <Field label="Rate name" help="Optional. Defaults to the agency’s name.">
            <Input value={rateName} onChange={(e) => setRateName(e.target.value)} maxLength={100} placeholder={name || "State"} autoComplete="off" />
          </Field>
          <Field label="Rate %" required error={s.err("percent")}>
            <Input inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="0.00" className="num text-right" />
          </Field>
        </div>
      </div>
      <div className="flex gap-2">
        <Button type="submit" loading={s.pending}>Add the agency</Button>
        {!first && <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>}
      </div>
    </form>
  );
}

/** an agency's details and rates, each editable in place */
export function AgencyTools({ a, canWrite }: { a: AgencyRow; canWrite: boolean }) {
  const [editing, setEditing] = React.useState(false);
  const [name, setName] = React.useState(a.name);
  const [freq, setFreq] = React.useState<Frequency>(a.frequency);
  const [start, setStart] = React.useState(a.startDate);
  const s = useSave();
  if (!canWrite) return null;
  if (!editing) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>Edit agency</Button>
        <Button size="sm" variant="ghost" loading={s.pending} onClick={() => s.run(() => setTaxActiveAction("agency", a.id, !a.active), a.active ? `${a.name} turned off` : `${a.name} turned on`)}>
          {a.active ? "Stop using" : "Use again"}
        </Button>
        {s.error && <p className="w-full text-sm text-danger">{s.error.message}</p>}
      </div>
    );
  }
  return (
    <form aria-label={`Edit ${a.name}`} noValidate className="flex flex-col gap-3" onSubmit={(e) => {
      e.preventDefault();
      s.run(() => saveAgencyAction(a.id, { name, frequency: freq, startDate: start }), "Agency saved", () => setEditing(false));
    }}>
      <Problem error={s.error} fields={["name"]} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Agency" error={s.err("name")}><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></Field>
        <Field label="How often you file"><Select value={freq} onChange={(e) => setFreq(e.target.value as Frequency)}>{Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Collecting since"><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="num" /></Field>
      </div>
      <div className="flex gap-2"><Button type="submit" size="sm" loading={s.pending}>Save</Button><Button type="button" size="sm" variant="secondary" onClick={() => setEditing(false)}>Cancel</Button></div>
    </form>
  );
}

/** one rate: its name and percent, changed in place */
export function RateRow({ agencyId, r, canWrite }: { agencyId: string; r: { id: string; name: string; percent: string; active: boolean } | null; canWrite: boolean }) {
  const [editing, setEditing] = React.useState(!r);
  const [name, setName] = React.useState(r?.name ?? "");
  const [percent, setPercent] = React.useState(r?.percent ?? "");
  const s = useSave();
  if (!editing && r) {
    return (
      <li className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span className={r.active ? "" : "text-muted line-through"}>{r.name} <span className="num text-muted">{r.percent}%</span></span>
        {canWrite && (
          <span className="flex gap-1">
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Change</Button>
            <Button size="sm" variant="ghost" loading={s.pending} onClick={() => s.run(() => setTaxActiveAction("rate", r.id, !r.active), r.active ? `${r.name} turned off` : `${r.name} turned on`)}>{r.active ? "Stop using" : "Use again"}</Button>
          </span>
        )}
        {s.error && <p className="w-full text-sm text-danger">{s.error.message}</p>}
      </li>
    );
  }
  if (!canWrite) return null;
  return (
    <li className="py-2">
      <form aria-label={r ? `Change ${r.name}` : "Add a rate"} noValidate className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
        e.preventDefault();
        s.run(() => saveRateAction(r?.id ?? null, { agencyId, name, percent }), r ? "Rate saved" : `${name.trim()} added`, () => { if (r) setEditing(false); else { setName(""); setPercent(""); } });
      }}>
        <Field label="Rate name" error={s.err("name")} className="min-w-40 flex-1"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="County" /></Field>
        <Field label="Rate %" error={s.err("percent")} className="w-28"><Input inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="0.00" className="num text-right" /></Field>
        <Button type="submit" size="sm" loading={s.pending}>{r ? "Save" : "Add rate"}</Button>
        {r && <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(false)}>Cancel</Button>}
        {r && <p className="w-full text-xs text-muted">A new percent applies to sales saved from now on. Sales already saved keep their tax until they’re edited.</p>}
        {s.error && !["name", "percent"].includes(s.error.field ?? "") && <p className="w-full text-sm text-danger">{s.error.message}</p>}
      </form>
    </li>
  );
}

/** a combined rate: a name and the agency rates it charges together */
export function CodeForm({ code, rates, canWrite }: { code: TaxCodeRow | null; rates: { id: string; label: string }[]; canWrite: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState(code?.name ?? "");
  const [chosen, setChosen] = React.useState<string[]>(code?.parts.map((p) => p.rateId) ?? []);
  const s = useSave();
  if (!canWrite) return null;
  if (!open) {
    return (
      <span className="flex gap-1">
        <Button size="sm" variant={code ? "ghost" : "secondary"} onClick={() => setOpen(true)}>{code ? "Change" : "Add a combined rate"}</Button>
        {code && <Button size="sm" variant="ghost" loading={s.pending} onClick={() => s.run(() => setTaxActiveAction("code", code.id, !code.active), code.active ? `${code.name} turned off` : `${code.name} turned on`)}>{code.active ? "Stop using" : "Use again"}</Button>}
        {s.error && <span className="text-sm text-danger">{s.error.message}</span>}
      </span>
    );
  }
  return (
    <form aria-label={code ? `Change ${code.name}` : "Add a combined rate"} noValidate className="flex w-full flex-col gap-3" onSubmit={(e) => {
      e.preventDefault();
      s.run(() => saveCodeAction(code?.id ?? null, { name, rateIds: chosen }), code ? "Rate saved" : `${name.trim()} added`, () => { setOpen(false); if (!code) { setName(""); setChosen([]); } });
    }}>
      <Problem error={s.error} fields={["name"]} />
      <Field label="Name" error={s.err("name")} help="What you’ll pick on a sale, like “Denver”" className="max-w-sm"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold">Rates it charges together</legend>
        {rates.map((r) => (
          <label key={r.id} className="flex items-center gap-2 text-sm">
            <Checkbox checked={chosen.includes(r.id)} onCheckedChange={(c) => setChosen((xs) => (c === true ? [...xs, r.id] : xs.filter((x) => x !== r.id)))} />{r.label}
          </label>
        ))}
      </fieldset>
      <div className="flex gap-2"><Button type="submit" size="sm" loading={s.pending}>Save</Button><Button type="button" size="sm" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}
