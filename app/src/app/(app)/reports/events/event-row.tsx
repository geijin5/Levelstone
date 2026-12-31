"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, Pencil, Trash2 } from "lucide-react";
import { Button, IconButton, useToast } from "@/components/ui";
import { copyEventAction, removeEventAction } from "./actions";
import { EventForm, type EventValues } from "./event-form";

/** edit, copy to next year, or remove one event */
export function EventControls({ id, name, initial, shops, past }: { id: string; name: string; initial: EventValues; shops: { id: string; name: string }[]; past: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [pending, start] = React.useTransition();
  const go = (fn: () => Promise<{ ok: boolean; message?: string }>, title: string) => start(async () => {
    const r = await fn();
    if (!r.ok) return toast({ tone: "danger", title: r.message ?? "That didn’t work" });
    toast({ tone: "success", title });
    router.refresh();
  });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1">
        {past && <Button size="sm" variant="secondary" loading={pending} onClick={() => go(() => copyEventAction(id), `${name} is on next year’s calendar`)}><CalendarPlus aria-hidden className="size-4" />Add it next year</Button>}
        <IconButton label={`Edit ${name}`} variant="ghost" icon={<Pencil className="size-4" />} onClick={() => setOpen(!open)} />
        <IconButton label={`Remove ${name}`} variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => { if (confirm(`Remove ${name}?`)) go(() => removeEventAction(id), "Event removed"); }} />
      </div>
      {open && <div className="rounded-md bg-surface p-3"><EventForm id={id} initial={initial} shops={shops} onDone={() => setOpen(false)} /></div>}
    </div>
  );
}
