"use client";
import { useActionState } from "react";
import { Banner, Button, Field, Input, Select, Stepper } from "@/components/ui";
import { setupCompany, type SetupState } from "./actions";

import { MONTHS } from "@/lib/util/calendar";
import { CHART_KINDS, CHART_KIND_KEYS, type ChartKind } from "@/lib/starter-charts";
import { useState } from "react";
import { LOGO_ACCEPT, LOGO_HELP, logoProblem, useObjectUrl } from "@/components/app/logo-upload";

export function SetupForm({ zones, defaultZone }: { zones: string[]; defaultZone: string }) {
  const [state, action, pending] = useActionState<SetupState, FormData>(setupCompany, {});
  const [chart, setChart] = useState<ChartKind>("general");
  const adds = CHART_KINDS[chart].accounts;
  const [logo, setLogo] = useState<File | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const preview = useObjectUrl(logo);
  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      <Stepper steps={["Your business", "Your books", "Done"]} current={0} />
      {state.message && <Banner tone="danger" title="Not set up">{state.message}</Banner>}
      <Field label="Business name" required error={state.errors?.name}>
        <Input name="name" autoComplete="organization" autoFocus maxLength={120} />
      </Field>
      <Field
        label="Starter accounts for"
        help={adds.length ? `${CHART_KINDS[chart].blurb} Adds ${adds.length} accounts to the basics, such as ${adds.slice(0, 3).map((a) => a.name).join(", ")}.` : CHART_KINDS[chart].blurb}
        error={state.errors?.chart}
      >
        <Select name="chart" value={chart} onChange={(e) => setChart(e.target.value as ChartKind)}>
          {CHART_KIND_KEYS.map((k) => <option key={k} value={k}>{CHART_KINDS[k].label}</option>)}
        </Select>
      </Field>
      <Field label="What kind of work do you do?" help="Optional. Shown in your company settings.">
        <Input name="industry" placeholder="For example: design studio, plumbing, bakery" maxLength={80} />
      </Field>
      <Field label="Logo" help={`Optional. It goes on your invoices, receipts and the page customers pay on. ${LOGO_HELP} You can add it later in Settings.`} error={logoError ?? state.errors?.logo}>
        <div className="flex flex-col gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the chosen file */}
          {preview && <img src={preview} alt="The logo you chose" className="block h-auto max-h-16 w-auto max-w-[200px]" />}
          <Input
            name="logo"
            type="file"
            accept={LOGO_ACCEPT}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              const problem = f ? logoProblem(f) : null;
              setLogoError(problem);
              if (problem) e.target.value = ""; // not sent with the form
              setLogo(problem ? null : f);
            }}
          />
        </div>
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Time zone" help="Decides what 'today' and 'overdue' mean" error={state.errors?.timezone}>
          <Select name="timezone" defaultValue={defaultZone}>
            {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
          </Select>
        </Field>
        <Field label="Fiscal year starts in" error={state.errors?.fiscalYearStartMonth}>
          <Select name="fiscalYearStartMonth" defaultValue="1">
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </Select>
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-xs text-muted">Report income and expenses</legend>
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name="accountingMethod" value="accrual" defaultChecked className="mt-1 accent-(--ds-color-accent)" />
          <span><strong>When you invoice or get a bill</strong> (accrual). Most businesses with invoices use this.</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name="accountingMethod" value="cash" className="mt-1 accent-(--ds-color-accent)" />
          <span><strong>When money actually moves</strong> (cash). You can switch later; reports can show either.</span>
        </label>
      </fieldset>
      <div className="flex justify-end">
        <Button type="submit" size="lg" loading={pending}>Create my books</Button>
      </div>
    </form>
  );
}
