"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { Button, Card, Field, Input, Select, useToast } from "@/components/ui";
import type { Checklist, ChecklistItem } from "@/lib/services/checklists";
import { moveItemAction, removeItemAction, removeListAction, saveItemAction, saveListAction, seasonStarterAction, starterAction } from "../actions";

function useAct() {
  const router = useRouter();
  const toast = useToast();
  return async (p: Promise<{ ok: boolean; message?: string }>, done?: string) => {
    const r = await p;
    if (!r.ok) { toast({ tone: "danger", title: (r as { message: string }).message }); return false; }
    if (done) toast({ tone: "success", title: done });
    router.refresh();
    return true;
  };
}

function ItemForm({ checklistId, item, onDone }: { checklistId: string; item?: ChecklistItem; onDone?: () => void }) {
  const act = useAct();
  const [text, setText] = React.useState(item?.text ?? "");
  const [kind, setKind] = React.useState<"tick" | "number">(item?.kind ?? "tick");
  const [unit, setUnit] = React.useState(item?.unit ?? "°F");
  const [min, setMin] = React.useState(item?.min_value != null ? String(item.min_value) : "");
  const [max, setMax] = React.useState(item?.max_value != null ? String(item.max_value) : "");
  const [busy, setBusy] = React.useState(false);
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      const ok = await act(saveItemAction({ id: item?.id, checklistId, text, kind, unit, min: min as unknown as number, max: max as unknown as number }));
      setBusy(false);
      if (ok) { if (!item) { setText(""); setMin(""); setMax(""); } onDone?.(); }
    }}>
      <Field label={item ? "Job" : "New job"} className="min-w-56 flex-1"><Input value={text} maxLength={120} onChange={(e) => setText(e.target.value)} placeholder="e.g. Toppings bar refilled" /></Field>
      <Field label="Kind" className="w-36">
        <Select value={kind} onChange={(e) => setKind(e.target.value as "tick" | "number")}>
          <option value="tick">Tick off</option>
          <option value="number">Reading</option>
        </Select>
      </Field>
      {kind === "number" && <>
        <Field label="Unit" className="w-20"><Input value={unit} maxLength={10} onChange={(e) => setUnit(e.target.value)} /></Field>
        <Field label="Lowest OK" className="w-24"><Input inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
        <Field label="Highest OK" className="w-24"><Input inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} /></Field>
      </>}
      <Button type="submit" size="sm" variant={item ? "primary" : "secondary"} loading={busy} disabled={!text.trim()}>{item ? "Save" : "Add"}</Button>
      {item && <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>}
    </form>
  );
}

function ListCard({ list }: { list: Checklist }) {
  const act = useAct();
  const [editing, setEditing] = React.useState<string | null>(null);
  const [name, setName] = React.useState(list.name);
  const [schedule, setSchedule] = React.useState(list.schedule);
  const describe = (i: ChecklistItem) => i.kind === "tick" ? null
    : `Reading${i.min_value != null || i.max_value != null ? `, OK ${i.min_value ?? "any"} to ${i.max_value ?? "any"}${i.unit ?? ""}` : ""}`;
  return (
    <Card title={list.name}>
      <div className="flex flex-col gap-4">
        <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); await act(saveListAction({ id: list.id, name, schedule }), "Saved"); }}>
          <Field label="List name" className="w-56"><Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Done" className="w-40">
            <Select value={schedule} onChange={(e) => setSchedule(e.target.value as "daily" | "season")}>
              <option value="daily">Every day</option>
              <option value="season">Once a season</option>
            </Select>
          </Field>
          <Button type="submit" size="sm" variant="ghost" disabled={(name === list.name && schedule === list.schedule) || !name.trim()}>Save</Button>
          <Button type="button" size="sm" variant="ghost" onClick={async () => { if (confirm(`Remove the ${list.name} list? Past days stay in the record.`)) await act(removeListAction(list.id), "List removed"); }}>Remove list</Button>
        </form>
        <ol className="flex flex-col">
          {list.items.map((i, n) => (
            <li key={i.id} className="flex flex-col gap-2 border-b border-border py-2 last:border-0">
              {editing === i.id ? <ItemForm checklistId={list.id} item={i} onDone={() => setEditing(null)} /> : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-48 flex-1 text-sm">{i.text}{describe(i) && <span className="text-muted"> · {describe(i)}</span>}</span>
                  <Button size="sm" variant="ghost" aria-label={`Move ${i.text} up`} disabled={n === 0} onClick={() => void act(moveItemAction(i.id, "up"))}><ArrowUp aria-hidden className="size-4" /></Button>
                  <Button size="sm" variant="ghost" aria-label={`Move ${i.text} down`} disabled={n === list.items.length - 1} onClick={() => void act(moveItemAction(i.id, "down"))}><ArrowDown aria-hidden className="size-4" /></Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(i.id)}>Change</Button>
                  <Button size="sm" variant="ghost" aria-label={`Remove ${i.text}`} onClick={() => void act(removeItemAction(i.id))}><Trash2 aria-hidden className="size-4" /></Button>
                </div>
              )}
            </li>
          ))}
        </ol>
        <ItemForm checklistId={list.id} />
      </div>
    </Card>
  );
}

export function SetupLists({ lists }: { lists: Checklist[] }) {
  const act = useAct();
  const [name, setName] = React.useState("");
  const [schedule, setSchedule] = React.useState<"daily" | "season">("daily");
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {lists.map((l) => <ListCard key={l.id} list={l} />)}
      <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await act(saveListAction({ name, schedule }), "List added")) setName(""); }}>
        <Field label="New list" className="w-56"><Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mid-shift" /></Field>
        <Field label="Done" className="w-40">
          <Select value={schedule} onChange={(e) => setSchedule(e.target.value as "daily" | "season")}>
            <option value="daily">Every day</option>
            <option value="season">Once a season</option>
          </Select>
        </Field>
        <Button type="submit" variant="secondary" disabled={!name.trim()}>Add list</Button>
        {!lists.some((l) => l.schedule === "daily") && <Button type="button" variant="ghost" onClick={() => void act(starterAction(), "Opening and Closing lists added")}>Add opening and closing lists</Button>}
        {!lists.some((l) => l.schedule === "season") && <Button type="button" variant="ghost" onClick={() => void act(seasonStarterAction(), "End of season and Reopening lists added")}>Add season lists</Button>}
      </form>
    </div>
  );
}
