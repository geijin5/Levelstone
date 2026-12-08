"use client";
import * as React from "react";
import Link from "next/link";
import { Field, Select, useToast } from "@/components/ui";
import { setTxnJobAction } from "@/lib/actions/jobs";

export function JobSelect({ transactionId, current, jobs, canWrite }: { transactionId: string; current: string | null; jobs: { id: string; name: string }[]; canWrite: boolean }) {
  const toast = useToast();
  const [value, setValue] = React.useState(current ?? "");
  const [error, setError] = React.useState<string | undefined>();
  const [pending, start] = React.useTransition();
  const name = jobs.find((j) => j.id === value)?.name;
  if (!canWrite) {
    return value ? <p className="text-sm"><span className="text-muted">Job: </span><Link href={`/expenses/jobs/${value}`} className="text-accent underline underline-offset-2">{name}</Link></p> : null;
  }
  return (
    <div className="flex max-w-md items-end gap-3">
      <Field label="Job" help="Count this toward a job’s profit." error={error} className="flex-1">
        <Select value={value} disabled={pending} onChange={(e) => {
          const next = e.target.value, prev = value;
          setValue(next);
          setError(undefined);
          start(async () => {
            const r = await setTxnJobAction(transactionId, next || null);
            if (!r.ok) { setValue(prev); setError(r.message); return; }
            toast({ tone: "success", title: next ? `Added to ${jobs.find((j) => j.id === next)?.name}` : "Taken off the job" });
          });
        }}>
          <option value="">No job</option>
          {jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
        </Select>
      </Field>
      {value && <Link href={`/expenses/jobs/${value}`} className="pb-2 text-sm text-accent underline underline-offset-2">See the job</Link>}
    </div>
  );
}
