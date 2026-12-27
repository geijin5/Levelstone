"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check } from "lucide-react";
import { Button, Checkbox, Input, useToast, cn } from "@/components/ui";
import type { ChecklistItem } from "@/lib/services/checklists";
import { checkAction, finishAction } from "../../actions";

type C = { item_id: string; value: number | null; out_of_range: boolean; note: string | null; who: string | null; at: string };

function range(i: ChecklistItem) {
  const u = i.unit ?? "";
  if (i.min_value != null && i.max_value != null) return `${i.min_value} to ${i.max_value}${u}`;
  if (i.max_value != null) return `${i.max_value}${u} or below`;
  if (i.min_value != null) return `${i.min_value}${u} or above`;
  return null;
}

function Row({ item, check, runId, editable }: { item: ChecklistItem; check: C | undefined; runId: string; editable: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = React.useState(check?.value != null ? String(check.value) : "");
  const [note, setNote] = React.useState(check?.note ?? "");
  const [busy, setBusy] = React.useState(false);
  const save = async (done: boolean, extra: { value?: string; note?: string } = {}) => {
    setBusy(true);
    const r = await checkAction({ runId, itemId: item.id, done, value: (extra.value ?? value) as unknown as number, note: extra.note ?? note });
    setBusy(false);
    if (!r.ok) return toast({ tone: "danger", title: r.message });
    if (r.data?.outOfRange && !check?.out_of_range) toast({ tone: "danger", title: `${item.text} is outside ${range(item)}. Say what you did about it.` });
    router.refresh();
  };
  const limits = range(item);
  const off = check?.out_of_range;
  return (
    <li className={cn("flex flex-col gap-2 border-b border-border px-1 py-3 last:border-0", off && "rounded-md bg-danger-subtle px-3")}>
      {item.kind === "tick" ? (
        <Checkbox checked={!!check} disabled={!editable || busy} onCheckedChange={(v) => void save(v === true)} label={item.text} />
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-48 flex-1 flex-col">
            <label htmlFor={`v-${item.id}`} className="text-sm">{item.text}</label>
            {limits && <span className="text-xs text-muted">Should be {limits}</span>}
          </div>
          <div className="flex items-center gap-1">
            <Input id={`v-${item.id}`} inputMode="decimal" className="w-24" value={value} disabled={!editable} onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && value.trim()) void save(true); }} />
            {item.unit && <span className="text-sm text-muted">{item.unit}</span>}
          </div>
          {editable && <Button size="sm" variant={check ? "ghost" : "secondary"} loading={busy} disabled={!value.trim()} onClick={() => void save(true)}>{check ? "Update" : "Save"}</Button>}
          {editable && check && <Button size="sm" variant="ghost" onClick={() => { setValue(""); void save(false); }}>Clear</Button>}
        </div>
      )}
      {check && (
        <span className="flex items-center gap-1 text-xs text-muted">
          {off ? <AlertTriangle aria-hidden className="size-3.5 text-danger" /> : <Check aria-hidden className="size-3.5 text-success" />}
          {off && <span className="font-semibold text-danger">Outside {limits}. </span>}
          {check.who ?? "Someone"} at {check.at}
        </span>
      )}
      {off && (editable ? (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`n-${item.id}`} className="sr-only">What was done about it</label>
          <Input id={`n-${item.id}`} className="min-w-56 flex-1" placeholder="What did you do? e.g. moved tubs, called for repair" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          <Button size="sm" variant="secondary" disabled={!note.trim() || note === (check?.note ?? "")} onClick={() => void save(true, { note })}>Save note</Button>
        </div>
      ) : check?.note ? <p className="text-sm">Note: {check.note}</p> : null)}
    </li>
  );
}

export function RunView({ runId, items, checks, editable, finished }: { runId: string; items: ChecklistItem[]; checks: C[]; editable: boolean; finished: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const done = items.filter((i) => checks.some((c) => c.item_id === i.id)).length;
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <div className="flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" aria-label="Jobs done" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done}>
          <div className="h-full bg-success" style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} />
        </div>
        <span className="text-sm text-muted">{done} of {items.length}</span>
      </div>
      {!editable && !finished && <p className="text-sm text-muted">This list was left unfinished.</p>}
      <ul className="rounded-lg border border-border px-3">
        {items.map((i) => <Row key={`${i.id}:${checks.find((c) => c.item_id === i.id)?.at ?? ""}`} item={i} check={checks.find((c) => c.item_id === i.id)} runId={runId} editable={editable} />)}
      </ul>
      {editable && !finished && (
        <Button className="self-start" loading={busy} disabled={done < items.length} onClick={async () => {
          setBusy(true);
          const r = await finishAction(runId);
          setBusy(false);
          if (!r.ok) return toast({ tone: "danger", title: r.message });
          toast({ tone: "success", title: "Checklist finished" });
          router.push("/checklists");
        }}>Finish</Button>
      )}
    </div>
  );
}
