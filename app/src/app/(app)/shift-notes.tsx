"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Trash2, Undo2 } from "lucide-react";
import { Banner, Button, Field, IconButton, Select, Textarea, cn, useToast } from "@/components/ui";
import { useStored } from "@/components/app/use-stored";
import type { ShiftNote } from "@/lib/services/shift-notes";
import { addNoteAction, deleteNoteAction, setNoteDoneAction } from "./notes-actions";

/** the shop this phone works at (the same choice as the scan screen) */
const LOC_KEY = "levelstone_stock_location";
const ago = (ts: string, tz: string) => new Date(ts).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: tz });

/** notes from the last shift, and one for the next */
export function ShiftNotes({ notes, shops, timezone, canDeleteAny }: { notes: ShiftNote[]; shops: { id: string; name: string }[]; timezone: string; canDeleteAny: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [here, setHere] = useStored(LOC_KEY, "");
  const [body, setBody] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const shown = notes.filter((n) => !here || !n.location_id || n.location_id === here);
  const act = (fn: () => Promise<{ ok: boolean; message?: string }>, done: string) => start(async () => {
    const r = await fn();
    if (!r.ok) return toast({ tone: "danger", title: r.message ?? "That didn’t work" });
    toast({ tone: "success", title: done });
    router.refresh();
  });
  return (
    <div className="flex flex-col gap-4">
      {shops.length > 1 && (
        <Field label="Your shop" className="max-w-56"><Select value={here} onChange={(e) => setHere(e.target.value)}><option value="">Every shop</option>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
      )}
      {shown.length === 0 ? <p className="text-sm text-muted">No notes from the last shift.</p> : (
        <ul className="flex flex-col gap-2" aria-label="Shift notes">
          {shown.map((n) => (
            <li key={n.id} className={cn("flex items-start gap-3 rounded-md border border-border p-3", n.done_at ? "opacity-60" : "bg-warning-subtle")}>
              <div className="min-w-0 flex-1">
                <p className={cn("whitespace-pre-wrap", n.done_at && "line-through")}>{n.body}</p>
                <p className="mt-1 text-xs text-muted">{n.author || "Someone"} · {ago(n.created_at, timezone)}{n.location ? ` · ${n.location}` : shops.length > 1 ? " · every shop" : ""}</p>
              </div>
              {n.done_at
                ? <IconButton label="Not done yet" variant="ghost" icon={<Undo2 className="size-4" />} disabled={pending} onClick={() => act(() => setNoteDoneAction(n.id, false), "Back on the list")} />
                : <Button size="sm" variant="secondary" disabled={pending} onClick={() => act(() => setNoteDoneAction(n.id, true), "Marked done")}><Check aria-hidden className="size-4" />Done</Button>}
              {(n.mine || canDeleteAny) && <IconButton label="Delete note" variant="ghost" icon={<Trash2 className="size-4" />} disabled={pending} onClick={() => act(() => deleteNoteAction(n.id), "Note deleted")} />}
            </li>
          ))}
        </ul>
      )}
      <form className="flex flex-col gap-2" aria-label="New shift note" onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await addNoteAction({ body, locationId: here || null });
          if (!r.ok) return setError(r.message);
          setBody("");
          toast({ tone: "success", title: "Note left for the next shift" });
          router.refresh();
        });
      }}>
        {error && <Banner tone="danger" title={error} />}
        <Field label={`Leave a note for the next shift${here && shops.length > 1 ? ` at ${shops.find((s) => s.id === here)?.name ?? "this shop"}` : ""}`}>
          <Textarea rows={2} value={body} maxLength={1000} onChange={(e) => setBody(e.target.value)} placeholder="Out of mango. Freezer 2 is making a noise." />
        </Field>
        <Button type="submit" size="sm" className="self-start" loading={pending} disabled={!body.trim()}>Leave the note</Button>
      </form>
    </div>
  );
}
