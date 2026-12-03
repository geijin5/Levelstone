"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, useToast } from "@/components/ui";
import { applyVendorCreditsAction } from "@/app/(app)/expenses/actions";

/** puts a vendor's unused credits against their open bills, oldest due first */
export function ApplyVendorCredit({ vendorId, variant = "primary" }: { vendorId: string; variant?: "primary" | "secondary" }) {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = React.useTransition();
  return (
    <Button
      variant={variant}
      loading={pending}
      onClick={() =>
        start(async () => {
          const r = await applyVendorCreditsAction(vendorId);
          if (!r.ok) return toast({ tone: "danger", title: "Credit wasn't applied", description: r.message });
          toast({ tone: "success", title: "Credit applied to open bills" });
          router.refresh();
        })
      }
    >
      Apply credit to bills
    </Button>
  );
}
