"use client";
import * as React from "react";
import { Field, Select, useToast } from "@/components/ui";
import { setTxnLocationAction } from "@/lib/actions/locations";

export function LocationSelect({ transactionId, current, locations, canWrite }: { transactionId: string; current: string | null; locations: { id: string; name: string }[]; canWrite: boolean }) {
  const toast = useToast();
  const [value, setValue] = React.useState(current ?? "");
  const [error, setError] = React.useState<string | undefined>();
  const [pending, start] = React.useTransition();
  const name = locations.find((l) => l.id === value)?.name;
  if (!canWrite) return value ? <p className="text-sm"><span className="text-muted">Location: </span>{name}</p> : null;
  return (
    <Field label="Location" help="Which shop or branch this counts for on the profit and loss by location." error={error} className="max-w-md">
      <Select value={value} disabled={pending} onChange={(e) => {
        const next = e.target.value, prev = value;
        setValue(next);
        setError(undefined);
        start(async () => {
          const r = await setTxnLocationAction(transactionId, next || null);
          if (!r.ok) { setValue(prev); setError(r.message); return; }
          toast({ tone: "success", title: next ? `Counted for ${locations.find((l) => l.id === next)?.name}` : "No location now" });
        });
      }}>
        <option value="">No location</option>
        {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </Select>
    </Field>
  );
}
