"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, Checkbox, Field, Input, useToast } from "@/components/ui";
import type { MyItem, TrainingItem } from "@/lib/services/training";
import { removeItemAction, saveItemAction, signOffAction, starterAction, tickAction } from "./actions";

const bySection = <T extends { section: string }>(items: T[]) => [...new Set(items.map((i) => i.section))].map((s) => ({ section: s, items: items.filter((i) => i.section === s) }));

/** a person's own list, ticked as they go (read-only when the owner looks at someone else's) */
export function MyList({ items, readOnly = false }: { items: MyItem[]; readOnly?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  return (
    <div className="flex flex-col gap-5">
      {bySection(items).map((g) => (
        <section key={g.section} aria-labelledby={`sec-${g.section}`} className="flex flex-col gap-2">
          <h2 id={`sec-${g.section}`} className="text-sm font-semibold">{g.section}</h2>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {g.items.map((t) => (
              <li key={t.id} className="flex items-start gap-3 px-3 py-3">
                <Checkbox id={`t-${t.id}`} checked={!!t.done_at} disabled={readOnly || busy === t.id || !!t.signed_off_at}
                  onCheckedChange={async (c) => {
                    setBusy(t.id);
                    const r = await tickAction(t.id, c === true);
                    setBusy(null);
                    if (!r.ok) return toast({ tone: "danger", title: r.message });
                    router.refresh();
                  }} />
                <label htmlFor={`t-${t.id}`} className="flex flex-col gap-0.5 text-sm">
                  <span className={t.done_at ? "text-muted line-through decoration-1" : ""}>{t.text}</span>
                  {t.details && <span className="text-xs text-muted">{t.details}</span>}
                  {t.signed_off_at && <span className="text-xs text-success">Signed off</span>}
                </label>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function StarterButton() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  return <Button loading={busy} onClick={async () => {
    setBusy(true);
    const r = await starterAction();
    setBusy(false);
    if (!r.ok) return toast({ tone: "danger", title: r.message });
    toast({ tone: "success", title: `Added ${r.data} training jobs. Change any of them to fit your shops.` });
    router.refresh();
  }}>Add the suggested training list</Button>;
}

export function SignOff({ userId, email }: { userId: string; email: string }) {
  const router = useRouter();
  const toast = useToast();
  return <Button size="sm" variant="secondary" onClick={async () => {
    const r = await signOffAction(userId);
    if (!r.ok) return toast({ tone: "danger", title: r.message });
    toast({ tone: "success", title: r.data ? `Signed off ${r.data} for ${email}` : "Nothing new to sign off" });
    router.refresh();
  }}>Sign off what’s ticked</Button>;
}

/** the owner's list of jobs: add, change the wording, remove */
export function ListEditor({ items }: { items: TrainingItem[] }) {
  const router = useRouter();
  const toast = useToast();
  const sections = [...new Set(items.map((i) => i.section))];
  const [v, setV] = React.useState({ section: sections[0] ?? "Day one", text: "", details: "" });
  const [err, setErr] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border" aria-label="Training jobs">
        {items.map((t) => (
          <li key={t.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
            <span className="flex flex-col"><span>{t.text}</span><span className="text-xs text-muted">{t.section}</span></span>
            <Button size="sm" variant="ghost" aria-label={`Remove ${t.text}`} onClick={async () => {
              const r = await removeItemAction(t.id);
              if (!r.ok) return toast({ tone: "danger", title: r.message });
              router.refresh();
            }}>Remove</Button>
          </li>
        ))}
      </ul>
      <form aria-label="Add a training job" className="grid gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setErr(null);
        const r = await saveItemAction(null, v);
        setBusy(false);
        if (!r.ok) return setErr(r.message);
        setV({ ...v, text: "", details: "" });
        router.refresh();
      }}>
        <Field label="Section"><Input value={v.section} list="training-sections" maxLength={40} onChange={(e) => setV({ ...v, section: e.target.value })} /></Field>
        <datalist id="training-sections">{sections.map((s) => <option key={s} value={s} />)}</datalist>
        <Field label="What they learn" error={err ?? undefined}><Input value={v.text} maxLength={200} onChange={(e) => setV({ ...v, text: e.target.value })} placeholder="How to clean the dipping wells" required /></Field>
        <Button type="submit" loading={busy}>Add</Button>
      </form>
    </div>
  );
}
