"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Field, Input, Select } from "@/components/ui";
import { joinAction } from "./actions";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function JoinForm({ token, birthday, shops }: { token: string; birthday: string | null; shops: { id: string; name: string }[] }) {
  const router = useRouter();
  const [v, setV] = React.useState({ name: "", email: "", phone: "", birthMonth: "", birthDay: "", locationId: "", website: "" });
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [sent, setSent] = React.useState(false);
  const [pending, start] = React.useTransition();
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  const set = (k: keyof typeof v, val: string) => setV((o) => ({ ...o, [k]: val }));
  if (sent) return <div role="status" className="rounded-md bg-surface p-4 text-sm">You’re already in the club. We’ve emailed your card to {v.email} again.</div>;
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const r = await joinAction({ token, ...v });
        if (!r.ok) return setError({ message: r.message, field: r.field });
        const d = r.data!;
        if (d.status === "joined") return router.push(`/card/${d.code}?new=1`);
        setSent(true);
      });
    }}>
      {error && !["name", "email", "phone", "birthMonth", "birthDay"].includes(error.field ?? "") && <Banner tone="danger" title={error.message} />}
      <Field label="Your name" error={err("name")}><Input value={v.name} maxLength={80} autoComplete="given-name" onChange={(e) => set("name", e.target.value)} required /></Field>
      <Field label="Email" help="We send your card here" error={err("email")}><Input type="email" value={v.email} autoComplete="email" maxLength={254} onChange={(e) => set("email", e.target.value)} required /></Field>
      <Field label="Mobile number (optional)" help="So the counter can find your card by your number at checkout" error={err("phone")}><Input type="tel" value={v.phone} autoComplete="tel" maxLength={30} onChange={(e) => set("phone", e.target.value)} /></Field>
      {birthday && (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-xs text-muted">Birthday (optional): {birthday} on your birthday. No year needed.</legend>
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            <Field label="Month" hideLabel error={err("birthMonth")}><Select value={v.birthMonth} onChange={(e) => set("birthMonth", e.target.value)}><option value="">Month</option>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select></Field>
            <Field label="Day" hideLabel error={err("birthDay")}><Select value={v.birthDay} onChange={(e) => set("birthDay", e.target.value)}><option value="">Day</option>{Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</Select></Field>
          </div>
        </fieldset>
      )}
      {shops.length > 1 && <Field label="Your usual shop (optional)"><Select value={v.locationId} onChange={(e) => set("locationId", e.target.value)}><option value="">Either</option>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>}
      <div aria-hidden className="absolute -left-[9999px] h-0 overflow-hidden"><label>Website<input tabIndex={-1} autoComplete="off" value={v.website} onChange={(e) => set("website", e.target.value)} /></label></div>
      <Button type="submit" loading={pending} className="h-12 text-base">Get my card</Button>
      <p className="text-xs text-muted">We only email you your card{birthday ? " and your birthday treat" : ""}. Stop any time from your card.</p>
    </form>
  );
}
