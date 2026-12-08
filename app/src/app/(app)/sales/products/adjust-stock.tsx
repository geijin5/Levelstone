"use client";
import * as React from "react";
import { Button, Field, Input, useToast } from "@/components/ui";
import { adjustStock } from "../actions";

/** a count that doesn't match: set the real quantity on a date */
export function AdjustStock({ id, current, today }: { id: string; current: number; today: string }) {
  const toast = useToast();
  const [qty, setQty] = React.useState("");
  const [date, setDate] = React.useState(today);
  const [memo, setMemo] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  return (
    <form
      aria-label="Adjust quantity"
      className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (!qty.trim()) return setError("Enter how many you counted");
        start(async () => {
          const r = await adjustStock(id, { date, newQty: qty.trim(), memo });
          if (!r.ok) return setError(r.message);
          toast({ tone: "success", title: `Quantity on hand set to ${qty.trim()}` });
          setQty("");
          setMemo("");
        });
      }}
    >
      <Field label="Counted quantity" help={`Now ${current.toLocaleString("en-US", { maximumFractionDigits: 4 })}`} error={error ?? undefined} className="w-44">
        <Input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} className="num" />
      </Field>
      <Field label="Date" className="w-44"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="num" /></Field>
      <Field label="Reason (optional)" className="min-w-56 flex-1"><Input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={400} placeholder="e.g. damaged, year-end count" /></Field>
      <Button type="submit" variant="secondary" loading={pending}>Adjust quantity</Button>
    </form>
  );
}
