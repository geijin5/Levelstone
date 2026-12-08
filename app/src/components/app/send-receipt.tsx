"use client";
import * as React from "react";
import { Mail } from "lucide-react";
import { Button, useToast } from "@/components/ui";
import { emailReceipt } from "@/app/(app)/sales/actions";

/** emails the customer a receipt for this payment (again); no form, it goes where the automatic one went */
export function SendReceipt({ id, sentBefore }: { id: string; sentBefore: boolean }) {
  const toast = useToast();
  const [pending, start] = React.useTransition();
  return (
    <Button
      variant="secondary"
      loading={pending}
      onClick={() => start(async () => {
        const r = await emailReceipt(id);
        if (!r.ok) return toast({ title: "Receipt not sent", description: r.message, tone: "danger" });
        const { to, failed } = r.data!;
        toast(failed.length
          ? { title: `Receipt sent to ${to.join(", ")}`, description: `It didn't reach ${failed.join(", ")}.`, tone: "warning" }
          : { title: `Receipt sent to ${to.join(", ")}`, tone: "success" });
      })}
    >
      <Mail aria-hidden className="size-4" />{sentBefore ? "Email receipt again" : "Email receipt"}
    </Button>
  );
}
