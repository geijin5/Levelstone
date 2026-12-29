"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, Checkbox, Field, Input, useToast } from "@/components/ui";
import type { Program } from "@/lib/services/rewards";
import { newSignupLinkAction, saveProgramAction, setRewardsEnabledAction, turnOnRewardsAction } from "./actions";

export function TurnOnRewards() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  return <Button loading={busy} onClick={async () => {
    setBusy(true);
    const r = await turnOnRewardsAction();
    setBusy(false);
    if (!r.ok) return toast({ tone: "danger", title: r.message });
    router.refresh();
  }}>Turn on the rewards club</Button>;
}

export function ProgramForm({ p }: { p: Program }) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = React.useState({ punchesNeeded: String(p.punches_needed), reward: p.reward, birthdayEnabled: p.birthday_enabled, birthdayReward: p.birthday_reward });
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  return (
    <form aria-label="Rewards club settings" className="flex flex-col gap-4" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true); setError(null);
      const r = await saveProgramAction(v);
      setBusy(false);
      if (!r.ok) return setError({ message: r.message, field: r.field });
      toast({ tone: "success", title: "Saved" });
      router.refresh();
    }}>
      <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
        <Field label="Punches for a treat" error={err("punchesNeeded")} help="Buy 9, the 10th free: 9"><Input type="number" inputMode="numeric" min={2} max={50} value={v.punchesNeeded} onChange={(e) => setV({ ...v, punchesNeeded: e.target.value })} /></Field>
        <Field label="The free treat" error={err("reward")}><Input value={v.reward} maxLength={80} onChange={(e) => setV({ ...v, reward: e.target.value })} /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={v.birthdayEnabled} onCheckedChange={(c) => setV({ ...v, birthdayEnabled: c === true })} />Birthday treats, emailed a few days before</label>
      {v.birthdayEnabled && <Field label="The birthday treat" error={err("birthdayReward")}><Input value={v.birthdayReward} maxLength={80} onChange={(e) => setV({ ...v, birthdayReward: e.target.value })} /></Field>}
      <Button type="submit" variant="secondary" loading={busy} className="self-start">Save</Button>
    </form>
  );
}

export function LinkControls({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const toast = useToast();
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="ghost" onClick={async () => { const r = await setRewardsEnabledAction(!enabled); if (!r.ok) return toast({ tone: "danger", title: r.message }); router.refresh(); }}>{enabled ? "Pause sign-ups" : "Open sign-ups"}</Button>
      <Button size="sm" variant="ghost" onClick={async () => {
        if (!confirm("Make a new sign-up link? Printed QR codes and links on your website stop working. Members’ cards keep working.")) return;
        const r = await newSignupLinkAction(); if (!r.ok) return toast({ tone: "danger", title: r.message }); router.refresh();
      }}>New link</Button>
    </div>
  );
}
