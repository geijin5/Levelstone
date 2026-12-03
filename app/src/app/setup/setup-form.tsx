"use client";
import { useActionState } from "react";
import { Button, Field, Input, Select, Stepper } from "@/components/ui";
import { setupCompany, type SetupState } from "./actions";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function SetupForm({ zones, defaultZone }: { zones: string[]; defaultZone: string }) {
  const [state, action, pending] = useActionState<SetupState, FormData>(setupCompany, {});
  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      <Stepper steps={["Your business", "Your books", "Done"]} current={0} />
      <Field label="Business name" required error={state.errors?.name}>
        <Input name="name" autoComplete="organization" autoFocus maxLength={120} />
      </Field>
      <Field label="What kind of work do you do?" help="Optional. Helps us suggest categories later.">
        <Input name="industry" placeholder="For example: design studio, plumbing, bakery" maxLength={80} />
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
