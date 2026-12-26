"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Input, useToast } from "@/components/ui";
import { setCostAction } from "../actions";

const show = (c: number | null) => (c == null ? "" : (c / 100).toFixed(c % 1 ? 3 : 2));

/** a stock item's cost, saved when you leave the box or press Enter */
export function CostInput({ id, name, cents }: { id: string; name: string; cents: number | null }) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = React.useState(show(cents));
  const [saved, setSaved] = React.useState(show(cents));
  async function save() {
    if (v.trim() === saved) return;
    const r = await setCostAction(id, v);
    if (!r.ok) { toast({ tone: "danger", title: r.message }); return; }
    const s = show(r.data ?? null);
    setV(s); setSaved(s);
    toast({ tone: "success", title: r.data == null ? `Cost of ${name} cleared` : `${name}: $${s} each` });
    router.refresh();
  }
  return (
    <div className="ml-auto flex w-32 items-center gap-1">
      <span aria-hidden className="text-muted">$</span>
      <Input aria-label={`Cost of one ${name}`} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => void save()}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} className="num text-right" placeholder="0.00" />
    </div>
  );
}
