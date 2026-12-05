"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Checkbox, useToast } from "@/components/ui";
import { setAcceptOnlineAction, startPaymentsSetupAction } from "./actions";

export function SetupButton({ label, variant = "primary" }: { label: string; variant?: "primary" | "secondary" }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <div className="flex flex-col items-start gap-3">
      <Button variant={variant} loading={busy} onClick={async () => {
        setBusy(true);
        setError(null);
        const r = await startPaymentsSetupAction(); // on success the browser goes to Stripe
        if (r && !r.ok) { setError(r.message); setBusy(false); }
      }}>{label}</Button>
      {error && <Banner tone="danger" title="Couldn’t open Stripe">{error}</Banner>}
    </div>
  );
}

export function AcceptOnlineToggle({ on }: { on: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="flex flex-col gap-1">
    <Checkbox
      label="Show a Pay button on invoices"
      checked={on}
      disabled={busy}
      onCheckedChange={async (v) => {
        setBusy(true);
        const r = await setAcceptOnlineAction(v === true);
        setBusy(false);
        if (!r.ok) toast({ tone: "danger", title: "Not changed", description: r.message });
        else { toast({ tone: "success", title: v === true ? "Pay button on" : "Pay button off" }); router.refresh(); }
      }}
    />
    <p className="pl-6 text-sm text-muted">Customers pay from the invoice link you send them. Turn this off to stop taking card payments without closing your Stripe account.</p>
    </div>
  );
}
