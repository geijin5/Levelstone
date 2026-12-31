"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Checkbox, Field, Input, Select, Textarea, useToast } from "@/components/ui";
import { EVENT_KINDS } from "@/lib/event-kinds";
import { saveEventAction } from "./actions";

export type EventValues = { name: string; startDate: string; endDate: string; locationId: string; kind: string; notes: string; yearly: boolean };

export function EventForm({ id, initial, shops, onDone }: { id: string | null; initial: EventValues; shops: { id: string; name: string }[]; onDone?: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = React.useState(initial);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const set = (k: keyof EventValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  return (
    <form className="flex flex-col gap-3" aria-label={id ? `Edit ${initial.name}` : "Add an event"} onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const r = await saveEventAction(id, { ...v, kind: v.kind as keyof typeof EVENT_KINDS, locationId: v.locationId || null });
        if (!r.ok) return setError({ message: r.message, field: r.field });
        toast({ tone: "success", title: id ? "Saved" : `Added ${v.name.trim()}` });
        if (!id) setV({ ...initial });
        onDone?.();
        router.refresh();
      });
    }}>
      {error && !["name", "startDate", "endDate"].includes(error.field ?? "") && <Banner tone="danger" title={error.message} />}
      <Field label="Event" error={err("name")}><Input value={v.name} maxLength={120} onChange={set("name")} placeholder="Anaconda Days" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="First day" error={err("startDate")}><Input type="date" value={v.startDate} onChange={set("startDate")} /></Field>
        <Field label="Last day (optional)" error={err("endDate")}><Input type="date" value={v.endDate} min={v.startDate} onChange={set("endDate")} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kind"><Select value={v.kind} onChange={set("kind")}>{Object.entries(EVENT_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        {shops.length > 1 && <Field label="Near"><Select value={v.locationId} onChange={set("locationId")}><option value="">Both shops</option>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>}
      </div>
      <Field label="Notes (optional)"><Textarea rows={2} maxLength={1000} value={v.notes} onChange={set("notes")} placeholder="Parade goes past the shop at 10. Bring extra cones." /></Field>
      <Checkbox label="Happens every year" checked={v.yearly} onCheckedChange={(c) => setV((x) => ({ ...x, yearly: c === true }))} />
      <Button type="submit" size="sm" className="self-start" loading={pending}>{id ? "Save" : "Add the event"}</Button>
    </form>
  );
}
