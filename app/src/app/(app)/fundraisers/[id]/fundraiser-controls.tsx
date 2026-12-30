"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import { Banner, Button, Field, Input, useToast } from "@/components/ui";
import { removeFundraiserAction, setPaidAction } from "../actions";
import { FundraiserForm, type FundraiserValues } from "../fundraiser-form";

/** record the payment, or undo it */
export function PaidControl({ id, paidOn, today }: { id: string; paidOn: string | null; today: string }) {
  const router = useRouter();
  const toast = useToast();
  const [on, setOn] = React.useState(today);
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  if (paidOn) return (
    <Button size="sm" variant="ghost" className="self-start print:hidden" loading={pending} onClick={() => start(async () => {
      const r = await setPaidAction(id, null);
      if (!r.ok) return toast({ tone: "danger", title: r.message });
      router.refresh();
    })}>Not paid after all</Button>
  );
  return (
    <form className="flex flex-col gap-3 print:hidden" aria-label="Record the payment" onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const r = await setPaidAction(id, { on, note });
        if (!r.ok) return setError(r.message);
        toast({ tone: "success", title: "Marked paid" });
        router.refresh();
      });
    }}>
      {error && <Banner tone="danger" title={error} />}
      <div className="grid gap-3 sm:grid-cols-[11rem_1fr]">
        <Field label="Paid on"><Input type="date" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
        <Field label="How (optional)"><Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Check #1042" /></Field>
      </div>
      <Button type="submit" size="sm" className="self-start" loading={pending}>Mark paid</Button>
    </form>
  );
}

export function EditFundraiser({ id, initial, shops }: { id: string; initial: FundraiserValues; shops: { id: string; name: string }[] }) {
  const [open, setOpen] = React.useState(false);
  const [pending, start] = React.useTransition();
  const toast = useToast();
  return (
    <div className="flex flex-col gap-3 print:hidden">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => setOpen(!open)}><Pencil aria-hidden className="size-4" />{open ? "Close" : "Edit"}</Button>
        <Button size="sm" variant="ghost" loading={pending} onClick={() => { if (confirm("Delete this fundraiser?")) start(async () => { const r = await removeFundraiserAction(id); if (r && !r.ok) toast({ tone: "danger", title: r.message }); }); }}><Trash2 aria-hidden className="size-4" />Delete</Button>
      </div>
      {open && <FundraiserForm id={id} initial={initial} shops={shops} onDone={() => setOpen(false)} />}
    </div>
  );
}
