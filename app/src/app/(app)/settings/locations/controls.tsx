"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Input, Select, useToast } from "@/components/ui";
import {
  accountLocationAction, locationActiveAction, mapSquareAction, rereadSquareAction, saveLocationAction, tagHistoryAction,
} from "@/lib/actions/locations";

type Loc = { id: string; name: string };

export function AddLocation() {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = React.useState("");
  const [error, setError] = React.useState<string | undefined>();
  const [pending, start] = React.useTransition();
  return (
    <form className="flex max-w-md items-end gap-2" onSubmit={(e) => {
      e.preventDefault();
      setError(undefined);
      start(async () => {
        const r = await saveLocationAction(null, name);
        if (!r.ok) return setError(r.message);
        toast({ tone: "success", title: `${name.trim()} added` });
        setName("");
        router.refresh();
      });
    }}>
      <Field label="New location" error={error} className="flex-1">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="A shop, branch or site" />
      </Field>
      <Button type="submit" variant="secondary" loading={pending}>Add</Button>
    </form>
  );
}

export function LocationRow({ loc }: { loc: { id: string; name: string; is_active: boolean } }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = React.useState(false);
  const [name, setName] = React.useState(loc.name);
  const [error, setError] = React.useState<string | undefined>();
  const [pending, start] = React.useTransition();
  if (editing) {
    return (
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault();
        setError(undefined);
        start(async () => {
          const r = await saveLocationAction(loc.id, name);
          if (!r.ok) return setError(r.message);
          setEditing(false);
          router.refresh();
        });
      }}>
        <Field label={`New name for ${loc.name}`} hideLabel error={error}><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus /></Field>
        <Button type="submit" size="sm" loading={pending}>Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => { setEditing(false); setName(loc.name); }}>Cancel</Button>
      </form>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Rename<span className="sr-only"> {loc.name}</span></Button>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => {
        const r = await locationActiveAction(loc.id, !loc.is_active);
        if (!r.ok) return toast({ tone: "danger", title: "Nothing changed", description: r.message });
        router.refresh();
      })}>{loc.is_active ? "Make inactive" : "Make active"}<span className="sr-only"> {loc.name}</span></Button>
    </div>
  );
}

export function AccountLocation({ account, locations }: { account: { id: string; name: string; location_id: string | null; untagged: number }; locations: Loc[] }) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = React.useState(account.location_id ?? "");
  const [pending, start] = React.useTransition();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label={`Location for ${account.name}`} hideLabel className="w-56">
        <Select value={value} disabled={pending} onChange={(e) => {
          const next = e.target.value, prev = value;
          setValue(next);
          start(async () => {
            const r = await accountLocationAction(account.id, next || null);
            if (!r.ok) { setValue(prev); return toast({ tone: "danger", title: "Not saved", description: r.message }); }
            toast({ tone: "success", title: next ? `New money through ${account.name} goes to ${locations.find((l) => l.id === next)?.name}` : `${account.name} has no location now` });
            router.refresh();
          });
        }}>
          <option value="">No location (mixed)</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Select>
      </Field>
      {account.location_id && account.untagged > 0 && (
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => start(async () => {
          const r = await tagHistoryAction(account.id);
          if (!r.ok) return toast({ tone: "danger", title: "Nothing changed", description: r.message });
          toast({ tone: "success", title: `${r.data!.tagged} past transaction${r.data!.tagged === 1 ? "" : "s"} tagged` });
          router.refresh();
        })}>
          Tag {account.untagged} past transaction{account.untagged === 1 ? "" : "s"}
        </Button>
      )}
    </div>
  );
}

export function SquareLocation({ connectionId, square, current, locations }: { connectionId: string; square: { id: string; name: string }; current: string | null; locations: Loc[] }) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = React.useState(current ?? "");
  const [pending, start] = React.useTransition();
  return (
    <Field label={`Location for Square’s ${square.name}`} hideLabel className="w-56">
      <Select value={value} disabled={pending} onChange={(e) => {
        const next = e.target.value, prev = value;
        setValue(next);
        start(async () => {
          const r = await mapSquareAction(connectionId, square.id, next || null);
          if (!r.ok) { setValue(prev); return toast({ tone: "danger", title: "Not saved", description: r.message }); }
          toast({ tone: "success", title: `${r.data!.lines} Square line${r.data!.lines === 1 ? "" : "s"} from ${square.name} updated` });
          router.refresh();
        });
      }}>
        <option value="">Not mapped</option>
        {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </Select>
    </Field>
  );
}

export function RereadSquare({ connectionId, lines }: { connectionId: string; lines: number }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = React.useTransition();
  return (
    <Button variant="secondary" size="sm" loading={pending} onClick={() => start(async () => {
      const r = await rereadSquareAction(connectionId);
      if (!r.ok) return toast({ tone: "danger", title: "Couldn’t read Square", description: r.message });
      if (r.data?.skipped) return toast({ tone: "warning", title: "Square didn’t answer", description: "Check the connection on Banking → Connections, then try again." });
      toast({ tone: "success", title: "Square history read again" });
      router.refresh();
    })}>
      Find the Square location of {lines} older line{lines === 1 ? "" : "s"}
    </Button>
  );
}
