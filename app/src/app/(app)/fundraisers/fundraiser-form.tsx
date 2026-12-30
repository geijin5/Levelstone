"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Field, Input, Select, Textarea, useToast } from "@/components/ui";
import { saveFundraiserAction } from "./actions";

export type FundraiserValues = { name: string; locationId: string; eventDate: string; startTime: string; endTime: string; percent: string; contact: string; notes: string };

export function FundraiserForm({ id, initial, shops, onDone }: { id: string | null; initial: FundraiserValues; shops: { id: string; name: string }[]; onDone?: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = React.useState(initial);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const set = (k: keyof FundraiserValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  return (
    <form className="flex flex-col gap-4" aria-label={id ? "Edit the fundraiser" : "New fundraiser"} onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const r = await saveFundraiserAction(id, { ...v, locationId: v.locationId || null });
        if (!r.ok) return setError({ message: r.message, field: r.field });
        toast({ tone: "success", title: id ? "Saved" : "Fundraiser added" });
        if (onDone) onDone();
        router.push(`/fundraisers/${r.data}`);
        router.refresh();
      });
    }}>
      {error && !["name", "eventDate", "startTime", "endTime", "percent", "locationId"].includes(error.field ?? "") && <Banner tone="danger" title={error.message} />}
      <Field label="Who it’s for" error={err("name")}><Input value={v.name} maxLength={120} onChange={set("name")} placeholder="Lincoln Elementary PTA" /></Field>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Day" error={err("eventDate")} className="sm:col-span-2"><Input type="date" value={v.eventDate} onChange={set("eventDate")} /></Field>
        <Field label="From" error={err("startTime")}><Input type="time" value={v.startTime} onChange={set("startTime")} /></Field>
        <Field label="To" error={err("endTime")}><Input type="time" value={v.endTime} onChange={set("endTime")} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Share of sales they get (%)" error={err("percent")}><Input inputMode="decimal" value={v.percent} onChange={set("percent")} /></Field>
        {shops.length > 1 && <Field label="Shop" error={err("locationId")}><Select value={v.locationId} onChange={set("locationId")}>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="">Both shops</option></Select></Field>}
      </div>
      <Field label="Contact (optional)" help="Who to pay, and how to reach them"><Input value={v.contact} maxLength={200} onChange={set("contact")} placeholder="Jen Park, PTA treasurer, (406) 555-0100" /></Field>
      <Field label="Notes (optional)"><Textarea rows={2} value={v.notes} maxLength={1000} onChange={set("notes")} placeholder="They’re handing out flyers; pay by check to Lincoln PTA" /></Field>
      <Button type="submit" className="self-start" loading={pending}>{id ? "Save" : "Add the fundraiser"}</Button>
    </form>
  );
}
