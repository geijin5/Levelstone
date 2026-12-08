"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonStyles, useToast } from "@/components/ui";
import { pauseRecurring, removeRecurring } from "./actions";

export function RecurringControls({ id, name, active, finished }: { id: string; name: string; active: boolean; finished: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = React.useTransition();
  const run = (f: () => Promise<{ ok: boolean; message?: string }>, done: string) => start(async () => {
    const r = await f();
    toast(r.ok ? { tone: "success", title: done } : { tone: "danger", title: r.message ?? "That didn’t work" });
    router.refresh();
  });
  return (
    <div className="flex justify-end gap-1">
      <Link href={`/settings/recurring/${id}`} className={buttonStyles({ variant: "ghost", size: "sm" })} aria-label={`Edit ${name}`}>Edit</Link>
      {!finished && (
        <Button variant="ghost" size="sm" disabled={pending} aria-label={`${active ? "Pause" : "Resume"} ${name}`}
          onClick={() => run(() => pauseRecurring(id, !active), active ? `${name} paused` : `${name} resumed`)}>{active ? "Pause" : "Resume"}</Button>
      )}
      <Button variant="ghost" size="sm" disabled={pending} aria-label={`Delete ${name}`}
        onClick={() => { if (confirm(`Delete ${name}? Transactions it already made stay.`)) run(() => removeRecurring(id), `${name} deleted`); }}>Delete</Button>
    </div>
  );
}
