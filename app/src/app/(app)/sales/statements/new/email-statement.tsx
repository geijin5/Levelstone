"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";
import { Banner, Button, Card, Field, Input, Textarea, useToast } from "@/components/ui";
import { emailStatement } from "../actions";

export function EmailStatement({ customerId, name, defaultTo }: { customerId: string; name: string; defaultTo: string }) {
  const router = useRouter();
  const toast = useToast();
  const [to, setTo] = React.useState(defaultTo);
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  return (
    <Card title={`Email ${name} this statement`}>
      <form
        className="flex flex-col gap-3"
        aria-label="Email the statement"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            const r = await emailStatement(customerId, { to, message });
            if (!r.ok) { setError(r.message); return; }
            toast({ tone: "success", title: `Statement sent to ${r.data?.to.join(", ")}` });
            router.refresh();
          });
        }}
      >
        {error && <Banner tone="danger" title="Not sent">{error}</Banner>}
        <Field label="To" help="Separate addresses with commas."><Input value={to} onChange={(e) => setTo(e.target.value)} required /></Field>
        <Field label="Message (optional)"><Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} maxLength={2000} /></Field>
        <div><Button type="submit" loading={pending}><Send aria-hidden className="size-4" />Email statement</Button></div>
      </form>
    </Card>
  );
}
