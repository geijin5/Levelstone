"use client";
import * as React from "react";
import { Banner, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { submitRequestAction } from "./actions";
import { BookedCalendar } from "./booked-calendar";

/** inside the business's website: tell the page around it how tall this is, so it never scrolls twice */
export function FitFrame() {
  React.useEffect(() => {
    if (window.parent === window) return;
    const send = () => window.parent.postMessage({ levelstoneHeight: Math.ceil(document.documentElement.scrollHeight) }, "*");
    const ro = new ResizeObserver(send);
    ro.observe(document.body);
    send();
    return () => ro.disconnect();
  }, []);
  return null;
}

export function RequestForm({ token, today, shops, booked = null }: { token: string; today: string; shops: { id: string; name: string }[]; booked?: string[] | null }) {
  const [v, setV] = React.useState({ name: "", email: "", phone: "", eventDate: "", startTime: "", place: "", guests: "", details: "", locationId: "", website: "" });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [done, setDone] = React.useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const err = (f: string) => (error?.field === f ? error.message : undefined);

  if (done) {
    return (
      <div role="status" className="flex flex-col gap-2 py-6 text-center">
        <h2 className="text-lg font-semibold">Thanks, we have your request</h2>
        <p className="text-sm text-muted">We’ll reply by {v.email && v.phone ? "email or phone" : v.email ? "email" : "phone"} soon.</p>
      </div>
    );
  }
  return (
    <form className="flex flex-col gap-4" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setError(null);
      const r = await submitRequestAction({ token, ...v });
      setBusy(false);
      if (!r.ok) return setError({ message: r.message, field: r.field });
      setDone(true);
    }}>
      <Field label="Your name" error={err("name")}><Input value={v.name} onChange={set("name")} maxLength={100} autoComplete="name" required /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Email" error={err("email")} help="Or a phone number: one of the two."><Input type="email" value={v.email} onChange={set("email")} autoComplete="email" /></Field>
        <Field label="Phone" error={err("phone")}><Input type="tel" value={v.phone} onChange={set("phone")} autoComplete="tel" maxLength={40} /></Field>
        {booked && <div className="sm:col-span-2"><BookedCalendar today={today} booked={booked} value={v.eventDate} onPick={(d) => setV((x) => ({ ...x, eventDate: d }))} /></div>}
        <Field label="Date of the event" error={err("eventDate") ?? (booked?.includes(v.eventDate) ? "We’re booked that day. Choose another date." : undefined)}><Input type="date" min={today} value={v.eventDate} onChange={set("eventDate")} required /></Field>
        <Field label="Start time (optional)"><Input type="time" value={v.startTime} onChange={set("startTime")} /></Field>
        <Field label="How many guests (optional)" error={err("guests")}><Input type="number" inputMode="numeric" min={1} value={v.guests} onChange={set("guests")} /></Field>
        {shops.length > 1 && (
          <Field label="Which shop (optional)" error={err("locationId")}>
            <Select value={v.locationId} onChange={set("locationId")}>
              <option value="">Either</option>
              {shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
        )}
      </div>
      <Field label="Where (optional)"><Input value={v.place} onChange={set("place")} maxLength={300} placeholder="An address, or pick up at the shop" /></Field>
      <Field label="What would you like? (optional)" help="Flavors, loaded teas, a cone bar, allergies: anything that helps us give you a price.">
        <Textarea value={v.details} onChange={set("details")} maxLength={2000} rows={4} />
      </Field>
      <div aria-hidden className="absolute -left-[9999px] h-0 overflow-hidden"><label>Website<input tabIndex={-1} autoComplete="off" value={v.website} onChange={set("website")} /></label></div>
      {error && ![...["name", "email", "phone", "eventDate", "guests"], ...(shops.length > 1 ? ["locationId"] : [])].includes(error.field ?? "") && <Banner tone="danger" title={error.message} />}
      <Button type="submit" className="h-12 text-base" loading={busy}>Send request</Button>
      <p className="text-xs text-muted">Your details go only to this business, to reply about your event.</p>
    </form>
  );
}
