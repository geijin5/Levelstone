"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { BellRing } from "lucide-react";
import { Button, Checkbox, useToast } from "@/components/ui";
import { saveCustomerReminders, sendReminderNow } from "@/app/(app)/settings/automation/actions";

/** a customer's switch for overdue invoice reminders (their Details tab) */
export function CustomerReminders({ id, on, canWrite }: { id: string; on: boolean; canWrite: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = React.useState(on);
  const [pending, start] = React.useTransition();
  return (
    <Checkbox
      checked={value}
      disabled={!canWrite || pending}
      label="Send this customer overdue reminders"
      onCheckedChange={(v) => {
        const next = v === true;
        setValue(next);
        start(async () => {
          const r = await saveCustomerReminders(id, next);
          if (!r.ok) { setValue(!next); toast({ tone: "danger", title: r.message }); return; }
          toast({ tone: "success", title: next ? "Overdue reminders on for this customer" : "No overdue reminders for this customer" });
          router.refresh();
        });
      }}
    />
  );
}

/** "Send a reminder" on an overdue invoice */
export function SendReminder({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = React.useTransition();
  return (
    <Button variant="secondary" loading={pending} onClick={() => start(async () => {
      const r = await sendReminderNow(id);
      toast(r.ok ? { tone: "success", title: `Reminder sent to ${r.data?.to.join(", ")}` } : { tone: "danger", title: r.message });
      router.refresh();
    })}>
      <BellRing aria-hidden className="size-4" />Send reminder
    </Button>
  );
}
