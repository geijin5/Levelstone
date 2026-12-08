"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { PackageCheck, Send } from "lucide-react";
import { Banner, Button, Card, Field, Input, Textarea, useToast } from "@/components/ui";
import { closePoAction, emailPoAction, receivePoAction } from "../actions";

export function EmailPo({ id, defaultTo }: { id: string; defaultTo: string }) {
  const router = useRouter();
  const toast = useToast();
  const [to, setTo] = React.useState(defaultTo);
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  return (
    <Card title="Email it to the vendor">
      <form className="flex flex-col gap-3" aria-label="Email the purchase order" onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await emailPoAction(id, { to, message });
          if (!r.ok) { setError(r.message); return; }
          toast({ tone: "success", title: `Purchase order sent to ${r.data?.to.join(", ")}` });
          router.refresh();
        });
      }}>
        {error && <Banner tone="danger" title="Not sent">{error}</Banner>}
        <Field label="To" help="Separate addresses with commas."><Input value={to} onChange={(e) => setTo(e.target.value)} required /></Field>
        <Field label="Message (optional)"><Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} maxLength={2000} /></Field>
        <div><Button type="submit" variant="secondary" loading={pending}><Send aria-hidden className="size-4" />Email purchase order</Button></div>
      </form>
    </Card>
  );
}

export function ReceivePo({ id, today }: { id: string; today: string }) {
  const router = useRouter();
  const toast = useToast();
  const [date, setDate] = React.useState(today);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  return (
    <Card title="Got the goods?">
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">Turn this order into a bill with the same products. That adds them to your stock and to what you owe the vendor.</p>
        {error && <Banner tone="danger" title="Not done">{error}</Banner>}
        <Field label="Received on" className="max-w-xs"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="num" /></Field>
        <div className="flex flex-wrap gap-2">
          <Button loading={pending} onClick={() => start(async () => { setError(null); const r = await receivePoAction(id, date); if (r && !r.ok) setError(r.message); })}><PackageCheck aria-hidden className="size-4" />Received: make the bill</Button>
          <Button variant="ghost" disabled={pending} onClick={() => start(async () => {
            if (!confirm("Close this order without a bill? Use this if it won't arrive.")) return;
            const r = await closePoAction(id);
            if (!r.ok) { setError(r.message); return; }
            toast({ tone: "success", title: "Order closed" });
            router.refresh();
          })}>Close without receiving</Button>
        </div>
      </div>
    </Card>
  );
}
