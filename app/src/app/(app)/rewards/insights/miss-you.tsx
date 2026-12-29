"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Checkbox, Field, Input, formatDate, useToast } from "@/components/ui";
import type { InsightMember } from "@/lib/services/rewards-insights";
import { sendMissYouAction } from "../actions";

/** choose lapsed members and email them an offer to come back */
export function MissYou({ members, today, defaultUntil }: { members: InsightMember[]; today: string; defaultUntil: string }) {
  const router = useRouter();
  const toast = useToast();
  const can = members.filter((m) => m.can_email);
  const [picked, setPicked] = React.useState<Set<string>>(() => new Set(can.map((m) => m.id)));
  const [offer, setOffer] = React.useState("a free topping on any cone");
  const [until, setUntil] = React.useState(defaultUntil);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const toggle = (id: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const last = (m: InsightMember) => m.last_visit_at ? `last in ${formatDate(m.last_visit_at.slice(0, 10))}` : `joined ${formatDate(m.created_at.slice(0, 10))}, never back`;

  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const r = await sendMissYouAction({ offer, until, memberIds: [...picked] });
        if (!r.ok) return setError({ message: r.message, field: r.field });
        const d = r.data ?? { sent: 0, skipped: 0 };
        toast({ tone: "success", title: `Sent to ${d.sent} ${d.sent === 1 ? "member" : "members"}${d.skipped ? ` · ${d.skipped} skipped (emailed in the last month, or stopped emails)` : ""}` });
        router.refresh();
      });
    }}>
      {error && !["offer", "until"].includes(error.field ?? "") && <Banner tone="danger" title={error.message} />}
      <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
        <Field label="What they get" help="“Come by for …”" error={error?.field === "offer" ? error.message : undefined}><Input value={offer} maxLength={200} onChange={(e) => setOffer(e.target.value)} /></Field>
        <Field label="Good through" error={error?.field === "until" ? error.message : undefined}><Input type="date" min={today} value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-semibold">Send to ({picked.size} of {members.length})</legend>
        <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto rounded-md border border-border p-2 text-sm">
          {members.map((m) => (
            <li key={m.id}>
              <Checkbox checked={picked.has(m.id)} disabled={!m.can_email} onCheckedChange={(v) => toggle(m.id, v === true)}
                label={`${m.name} · ${last(m)}${!m.email ? " · no email" : !m.can_email ? (m.missed_sent_at ? ` · emailed ${formatDate(m.missed_sent_at.slice(0, 10))}` : " · stopped emails") : ""}`} />
            </li>
          ))}
        </ul>
      </fieldset>
      <p className="text-xs text-muted">They get a short email from your business with the offer and a link to their card; staff see the card at the counter as usual. Each member gets this at most once a month.</p>
      <Button type="submit" className="self-start" loading={pending} disabled={!picked.size}>Email {picked.size} {picked.size === 1 ? "member" : "members"}</Button>
    </form>
  );
}
