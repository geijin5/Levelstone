"use client";
import * as React from "react";
import { Banner, Button, Field, Input } from "@/components/ui";
import { lookupAction } from "./actions";

export function LookupForm({ token, joinUrl }: { token: string; joinUrl: string }) {
  const [v, setV] = React.useState({ contact: "", website: "" });
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [sent, setSent] = React.useState(false);
  const [pending, start] = React.useTransition();
  if (sent)
    return (
      <div role="status" className="flex flex-col gap-2 rounded-md bg-surface p-4 text-sm">
        <p><strong>Check your email.</strong> If you’re in the club with that number or email, we’ve sent your card’s link there.</p>
        <p className="text-muted">Nothing came? You may have joined at the counter with just your number: <a href={joinUrl} target="_top" className="text-accent underline">sign up here with the same number</a> to add your email.</p>
      </div>
    );
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const r = await lookupAction({ token, ...v });
        if (!r.ok) return setError({ message: r.message, field: r.field });
        setSent(true);
      });
    }}>
      {error && error.field !== "contact" && <Banner tone="danger" title={error.message} />}
      <Field label="Your mobile number or email" error={error?.field === "contact" ? error.message : undefined}>
        <Input value={v.contact} maxLength={254} autoComplete="email" onChange={(e) => setV({ ...v, contact: e.target.value })} required />
      </Field>
      <div aria-hidden className="absolute -left-[9999px] h-0 overflow-hidden"><label>Website<input tabIndex={-1} autoComplete="off" value={v.website} onChange={(e) => setV({ ...v, website: e.target.value })} /></label></div>
      <Button type="submit" loading={pending}>Email me my card</Button>
      <p className="text-xs text-muted">Not a member yet? <a href={joinUrl} target="_top" className="text-accent underline">Join the rewards club</a>.</p>
    </form>
  );
}
