"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Card, Field, Input, Select, Textarea, useToast } from "@/components/ui";
import { createJobAction, deleteJobAction, jobStatusAction, updateJobAction } from "@/lib/actions/jobs";

type Customer = { id: string; name: string };

export function JobForm({ customers, job }: { customers: Customer[]; job?: { id: string; name: string; customer_id: string | null; notes: string | null } }) {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = React.useState(job?.name ?? "");
  const [customerId, setCustomer] = React.useState(job?.customer_id ?? "");
  const [notes, setNotes] = React.useState(job?.notes ?? "");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  return (
    <Card title={job ? "Details" : "New job"}>
      <form aria-label={job ? "Job details" : "New job"} className="flex flex-col gap-3" noValidate onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (!name.trim()) return setError({ message: "Enter a name", field: "name" });
        start(async () => {
          const input = { name, customerId: customerId || null, notes: notes || null };
          const r = job ? await updateJobAction(job.id, input) : await createJobAction(input);
          if (r && !r.ok) { setError(r); return; }
          if (job) { toast({ tone: "success", title: "Job saved" }); router.refresh(); }
        });
      }}>
        {error && error.field !== "name" && <Banner tone="danger" title="Not saved">{error.message}</Banner>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Job name" required error={error?.field === "name" ? error.message : undefined}><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Smith kitchen remodel" /></Field>
          <Field label="Customer" help="Optional">
            <Select value={customerId} onChange={(e) => setCustomer(e.target.value)}>
              <option value="">None</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
        </div>
        {job && <Field label="Notes"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} /></Field>}
        <div><Button type="submit" loading={pending}>{job ? "Save" : "Add job"}</Button></div>
      </form>
    </Card>
  );
}

export function JobStatusButtons({ id, status }: { id: string; status: "active" | "done" }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      {error && <Banner tone="danger" title="That didn’t work">{error}</Banner>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" loading={pending} onClick={() => start(async () => {
          const r = await jobStatusAction(id, status === "active" ? "done" : "active");
          if (!r.ok) { setError(r.message); return; }
          toast({ tone: "success", title: status === "active" ? "Marked done" : "Reopened" });
          router.refresh();
        })}>{status === "active" ? "Mark done" : "Reopen"}</Button>
        <Button variant="ghost" disabled={pending} onClick={() => start(async () => {
          if (!confirm("Delete this job? Its transactions stay; they just won’t be on a job.")) return;
          const r = await deleteJobAction(id);
          if (r && !r.ok) setError(r.message);
        })}>Delete job</Button>
      </div>
    </div>
  );
}
