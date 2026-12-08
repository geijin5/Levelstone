"use client";
import * as React from "react";
import Link from "next/link";
import { Banner, Button, Checkbox, Field, Input, Select, buttonStyles } from "@/components/ui";
import { saveRecurring } from "./actions";

export type ScheduleDefaults = {
  name: string; unit: "week" | "month" | "year"; every: number; dayOfMonth: number | null; startDate: string; endDate: string | null;
  maxOccurrences: number | null; autoSend: boolean;
};

/** the name and schedule of a recurring transaction (new from a transaction, or an existing one) */
export function ScheduleForm({ from, id, type, defaults, today, canEmail }: { from?: string; id?: string; type: string; defaults: ScheduleDefaults; today: string; canEmail: boolean }) {
  const [v, setV] = React.useState(defaults);
  const [ends, setEnds] = React.useState<"never" | "date" | "count">(defaults.endDate ? "date" : defaults.maxOccurrences ? "count" : "never");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const set = <K extends keyof ScheduleDefaults>(k: K, x: ScheduleDefaults[K]) => setV((o) => ({ ...o, [k]: x }));
  const fe = (f: string) => (error?.field === f ? error.message : undefined);
  return (
    <form
      className="flex max-w-xl flex-col gap-4"
      aria-label="Schedule"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await saveRecurring({
            from, id, name: v.name, unit: v.unit, every: v.every, dayOfMonth: v.unit === "month" ? v.dayOfMonth : null, startDate: v.startDate,
            endDate: ends === "date" ? v.endDate : null, maxOccurrences: ends === "count" ? v.maxOccurrences : null, autoSend: v.autoSend,
          });
          if (r && !r.ok) setError(r);
        });
      }}
    >
      {error && !["name", "every", "startDate", "endDate", "maxOccurrences"].includes(error.field ?? "") && <Banner tone="danger" title="Not saved">{error.message}</Banner>}
      <Field label="Name" required error={fe("name")} help={`A name for this recurring ${type}, so you can find it later.`}>
        <Input value={v.name} onChange={(e) => set("name", e.target.value)} maxLength={100} required />
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Repeat every" error={fe("every")} className="w-28">
          <Input type="number" min={1} max={52} value={v.every} onChange={(e) => set("every", Number(e.target.value))} className="num" />
        </Field>
        <Field label="Unit" className="w-36">
          <Select value={v.unit} onChange={(e) => set("unit", e.target.value as ScheduleDefaults["unit"])}>
            <option value="week">{v.every === 1 ? "week" : "weeks"}</option>
            <option value="month">{v.every === 1 ? "month" : "months"}</option>
            <option value="year">{v.every === 1 ? "year" : "years"}</option>
          </Select>
        </Field>
        {v.unit === "month" && (
          <Field label="On day" className="w-44">
            <Select value={String(v.dayOfMonth ?? "")} onChange={(e) => set("dayOfMonth", e.target.value ? Number(e.target.value) : null)}>
              <option value="">Same day as the first</option>
              {Array.from({ length: 30 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
              <option value="31">Last day of the month</option>
            </Select>
          </Field>
        )}
      </div>
      <Field label="First date" required error={fe("startDate")} help="The first one is made on this date, dated that day.">
        <Input type="date" min={today} value={v.startDate} onChange={(e) => set("startDate", e.target.value)} className="num" required />
      </Field>
      <Field label="Ends">
        <Select value={ends} onChange={(e) => setEnds(e.target.value as typeof ends)}>
          <option value="never">Never</option>
          <option value="date">On a date</option>
          <option value="count">After a number of times</option>
        </Select>
      </Field>
      {ends === "date" && (
        <Field label="End date" error={fe("endDate")}><Input type="date" min={v.startDate} value={v.endDate ?? ""} onChange={(e) => set("endDate", e.target.value || null)} className="num" required /></Field>
      )}
      {ends === "count" && (
        <Field label="Number of times" error={fe("maxOccurrences")}><Input type="number" min={1} max={1000} value={v.maxOccurrences ?? ""} onChange={(e) => set("maxOccurrences", e.target.value ? Number(e.target.value) : null)} className="num" required /></Field>
      )}
      {type === "invoice" && (
        <Checkbox checked={v.autoSend} onCheckedChange={(c) => set("autoSend", c === true)} disabled={!canEmail}
          label={canEmail ? "Email each invoice to the customer when it’s made" : "Email each invoice to the customer (add an email to the customer first)"} />
      )}
      <div className="flex gap-2">
        <Button type="submit" loading={pending}>{id ? "Save changes" : "Make recurring"}</Button>
        <Link href="/settings/recurring" className={buttonStyles({ variant: "ghost" })}>Cancel</Link>
      </div>
    </form>
  );
}
