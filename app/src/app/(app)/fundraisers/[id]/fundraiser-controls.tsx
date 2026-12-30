"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Pencil, Trash2 } from "lucide-react";
import { Banner, Button, Field, Input, Textarea, buttonStyles, useToast } from "@/components/ui";
import { CopyText } from "@/components/app/copy-text";
import { removeFundraiserAction, setPaidAction, shareFundraiserAction, stopSharingAction } from "../actions";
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

/** the flyer: a public page the group can share, print and hand out */
export function FlyerControl({ id, token, note: saved, origin }: { id: string; token: string | null; note: string | null; origin: string }) {
  const router = useRouter();
  const toast = useToast();
  const [note, setNote] = React.useState(saved ?? "");
  const [pending, start] = React.useTransition();
  const url = token ? `${origin}/fr/${token}` : null;
  const go = (fn: () => Promise<{ ok: boolean; message?: string }>, title: string) => start(async () => {
    const r = await fn();
    if (!r.ok) return toast({ tone: "danger", title: r.message ?? "That didn’t work" });
    toast({ tone: "success", title });
    router.refresh();
  });
  if (!url) return (
    <div className="flex flex-col gap-2 text-sm print:hidden">
      <p>A flyer page with the day, times, share and your address, and a QR code. Send the link to the group to share, or print it for them to hand out.</p>
      <Button size="sm" className="self-start" loading={pending} onClick={() => go(() => shareFundraiserAction(id), "Flyer made")}>Make the flyer</Button>
    </div>
  );
  return (
    <div className="flex flex-col gap-3 text-sm print:hidden">
      <p className="break-all text-xs text-muted" aria-label="Flyer link">{url}</p>
      <div className="flex flex-wrap gap-2">
        <a href={url} target="_blank" rel="noopener" className={buttonStyles({ variant: "secondary", size: "sm" })}><ExternalLink aria-hidden className="size-4" />Open the flyer</a>
        <CopyText value={url} label="Copy the link" />
        <Button size="sm" variant="ghost" loading={pending} onClick={() => { if (confirm("Stop sharing? The link stops working; making the flyer again gives a new link.")) go(() => stopSharingAction(id), "The flyer link is off"); }}>Stop sharing</Button>
      </div>
      <form className="flex flex-col gap-2" aria-label="Flyer note" onSubmit={(e) => { e.preventDefault(); go(() => shareFundraiserAction(id, note), "Saved on the flyer"); }}>
        <Field label="A line for supporters (optional)"><Textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Mention Lincoln PTA at the register. Thank you for supporting our 5th grade trip!" /></Field>
        <Button type="submit" size="sm" variant="secondary" className="self-start" loading={pending}>Save the line</Button>
      </form>
    </div>
  );
}
