"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Cake, Gift, Undo2 } from "lucide-react";
import { Button, Field, Input, useToast } from "@/components/ui";
import { showPhone } from "@/lib/phone";
import { useStored } from "@/components/app/use-stored";
import { punchAction, removeMemberAction, undoAction, giveBirthdayAction, giveFreeAction, setPhoneAction } from "../actions";

/** the shop this phone was last scanning at (the same choice as Stock's scan screen) */
const LOC_KEY = "levelstone_stock_location";
const UNDONE: Record<string, string> = { punch: "Punch undone", free_used: "Free treat put back", birthday_used: "Birthday treat put back" };

export function MemberActions({ id, freeWaiting, birthday, canUndo, reward, birthdayReward }: {
  id: string; freeWaiting: number; birthday: "ready" | "used" | null; canUndo: boolean; reward: string; birthdayReward: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [loc] = useStored(LOC_KEY, "");
  const [n, setN] = React.useState(1);
  const [busy, setBusy] = React.useState<string | null>(null);
  async function act(key: string, fn: () => Promise<{ ok: boolean; message?: string; data?: unknown }>, done: (d: unknown) => string) {
    setBusy(key);
    const r = await fn();
    setBusy(null);
    if (!r.ok) return toast({ tone: "danger", title: r.message ?? "Not saved" });
    toast({ tone: "success", title: done(r.data) });
    router.refresh();
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center rounded-lg border border-border" role="group" aria-label="How many punches">
          <button type="button" className="h-12 w-12 text-xl disabled:opacity-40" aria-label="One fewer" disabled={n <= 1} onClick={() => setN(n - 1)}>−</button>
          <span className="w-8 text-center text-lg font-semibold" aria-live="polite">{n}</span>
          <button type="button" className="h-12 w-12 text-xl disabled:opacity-40" aria-label="One more" disabled={n >= 20} onClick={() => setN(n + 1)}>+</button>
        </div>
        <Button className="h-12 flex-1 text-base" loading={busy === "punch"} onClick={() => act("punch", () => punchAction(id, n, loc || null), (d) => {
          const r = d as { earned: number };
          setN(1);
          return r.earned ? `Punched. They’ve earned ${r.earned === 1 ? "a free treat" : `${r.earned} free treats`}!` : `${n === 1 ? "Punched" : `${n} punches added`}`;
        })}>{n === 1 ? "Punch the card" : `Add ${n} punches`}</Button>
      </div>
      {freeWaiting > 0 && (
        <Button variant="secondary" className="h-12 text-base" loading={busy === "free"} onClick={() => act("free", () => giveFreeAction(id, loc || null), () => `Enjoy! Free treat given: ${reward}`)}>
          <Gift aria-hidden className="size-5" />Give the free treat ({freeWaiting} waiting)
        </Button>
      )}
      {birthday === "ready" && (
        <Button variant="secondary" className="h-12 text-base" loading={busy === "bday"} onClick={() => act("bday", () => giveBirthdayAction(id, loc || null), () => `Happy birthday! Given: ${birthdayReward}`)}>
          <Cake aria-hidden className="size-5" />Give the birthday treat
        </Button>
      )}
      {canUndo && (
        <Button variant="ghost" size="sm" className="self-start" loading={busy === "undo"} onClick={() => act("undo", () => undoAction(id), (k) => UNDONE[k as string] ?? "Undone")}>
          <Undo2 aria-hidden className="size-4" />Undo my last change
        </Button>
      )}
    </div>
  );
}

export function RemoveMember({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const toast = useToast();
  return <Button variant="ghost" size="sm" onClick={async () => {
    if (!confirm(`Remove ${name} from the club? Their card and punches go too.`)) return;
    const r = await removeMemberAction(id);
    if (!r.ok) return toast({ tone: "danger", title: r.message });
    router.push("/rewards");
  }}>Remove from the club</Button>;
}

/** the member's mobile number: how the Square register finds them */
export function PhoneControl({ id, phone }: { id: string; phone: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = React.useState(false);
  const [v, setV] = React.useState(showPhone(phone));
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  if (!editing)
    return (
      <p className="text-sm">
        {phone ? <>Mobile {showPhone(phone)} </> : <span className="text-muted">No mobile number. </span>}
        <button type="button" className="text-accent underline" onClick={() => setEditing(true)}>{phone ? "Change" : "Add one"}</button>
      </p>
    );
  return (
    <form className="flex flex-wrap items-end gap-2" aria-label="Mobile number" onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const r = await setPhoneAction(id, v);
        if (!r.ok) return setError(r.message);
        toast({ tone: "success", title: r.data ? `Saved ${showPhone(r.data)}` : "Number removed" });
        setEditing(false);
        router.refresh();
      });
    }}>
      <Field label="Mobile number" error={error ?? undefined} className="w-56"><Input type="tel" value={v} autoFocus maxLength={30} onChange={(e) => setV(e.target.value)} placeholder="(555) 123-4567" /></Field>
      <Button type="submit" size="sm" loading={pending}>Save</Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
    </form>
  );
}
