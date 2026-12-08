"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, Card, Field, Input, Textarea, useToast } from "@/components/ui";
import { testEmailAction } from "./actions";

/** development only: pretend an email arrived */
export function TestEmail() {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = React.useTransition();
  return (
    <Card title="Try it (development only)">
      <form aria-label="Send a test email" className="grid gap-3 sm:grid-cols-2" action={(fd) => start(async () => {
        const r = await testEmailAction(fd);
        toast(r.ok ? { tone: "success", title: "Test email received" } : { tone: "danger", title: r.message });
        router.refresh();
      })}>
        <Field label="From"><Input name="from" defaultValue="billing@vendor.test" /></Field>
        <Field label="Subject"><Input name="subject" defaultValue="Your receipt" /></Field>
        <Field label="Body" className="sm:col-span-2"><Textarea name="body" rows={2} defaultValue="Thanks for your order. Total: $42.50" /></Field>
        <Field label="File"><Input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.heic,.webp" /></Field>
        <div className="self-end"><Button type="submit" variant="secondary" loading={pending}>Receive test email</Button></div>
      </form>
    </Card>
  );
}
