"use client";
import * as React from "react";
import { Send } from "lucide-react";
import { Banner, Button, Dialog, DialogContent, Field, Input, Textarea, useToast } from "@/components/ui";
import { emailInvoice } from "@/app/(app)/sales/actions";

/**
 * S21 send: who gets it, a subject and a note. The email carries a link to the customer view
 * and the PDF. Sending again makes a fresh link (the old one stops working).
 */
export function SendInvoice({ id, defaultTo, subject, sentBefore, primary, noun = "invoice" }: { id: string; defaultTo: string; subject: string; sentBefore: boolean; primary: boolean; noun?: "invoice" | "statement" | "estimate" }) {
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [to, setTo] = React.useState(defaultTo);
  const [subj, setSubj] = React.useState(subject);
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const err = (f: string) => (error?.field === f ? error.message : undefined);

  function send() {
    setError(null);
    if (!to.trim()) return setError({ message: "Enter at least one email", field: "to" });
    start(async () => {
      const r = await emailInvoice(id, { to, subject: subj, message });
      if (!r.ok) return setError({ message: r.message, field: r.field });
      setOpen(false);
      const { to: sentTo, failed } = r.data!;
      toast(failed.length
        ? { title: `Sent to ${sentTo.join(", ")}`, description: `It didn't reach ${failed.join(", ")}. Check the address and send again.`, tone: "warning" }
        : { title: `Sent to ${sentTo.join(", ")}`, tone: "success" });
    });
  }

  return (
    <>
      <Button variant={primary ? "primary" : "secondary"} onClick={() => { setError(null); setOpen(true); }}>
        <Send aria-hidden className="size-4" />{sentBefore ? "Send again" : "Send"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={`Email this ${noun}`}
          description={sentBefore ? "The customer gets a new link. The link in the earlier email stops working." : noun === "estimate" ? "The customer gets a link to view it and accept or decline it online, with the PDF attached." : "The customer gets a link to view it online, with the PDF attached."}
          footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={send} loading={pending}>Send</Button></>}
        >
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); send(); }} noValidate>
            {error && !["to", "subject", "message"].includes(error.field ?? "") && <Banner tone="danger" title="Not sent">{error.message}</Banner>}
            <Field label="To" required error={err("to")} help="Separate several emails with commas. Each gets their own copy.">
              <Input type="text" inputMode="email" autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)} autoFocus />
            </Field>
            <Field label="Subject" required error={err("subject")}>
              <Input value={subj} onChange={(e) => setSubj(e.target.value)} maxLength={200} />
            </Field>
            <Field label="Note to the customer" error={err("message")} help="Optional. Goes above the link.">
              <Textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={4000} rows={4} />
            </Field>
            <button type="submit" hidden />
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
