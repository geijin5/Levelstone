"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, useToast } from "@/components/ui";
import { applyCustomerCredits } from "@/app/(app)/sales/actions";

/** puts a customer's unused credit memos against their open invoices, oldest due first */
export function ApplyCredits({ customerId, variant = "primary" }: { customerId: string; variant?: "primary" | "secondary" }) {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = React.useTransition();
  return (
    <Button
      variant={variant}
      loading={pending}
      onClick={() =>
        start(async () => {
          const r = await applyCustomerCredits(customerId);
          if (!r.ok) return toast({ tone: "danger", title: "Credit wasn't applied", description: r.message });
          toast({ tone: "success", title: "Credit applied to open invoices" });
          router.refresh();
        })
      }
    >
      Apply credit
    </Button>
  );
}
