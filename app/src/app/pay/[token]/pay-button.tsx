"use client";
import * as React from "react";
import { Lock } from "lucide-react";
import { Banner, Button } from "@/components/ui";
import { payInvoiceAction } from "./actions";

export function PayButton({ token, amount }: { token: string; amount: string }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <Button size="lg" loading={busy} onClick={async () => {
        setBusy(true);
        setError(null);
        const r = await payInvoiceAction(token); // on success the browser goes to Stripe
        if (r?.message) { setError(r.message); setBusy(false); }
      }}>Pay {amount}</Button>
      <p className="flex items-center gap-1 text-xs text-muted"><Lock aria-hidden className="size-3" />Secure checkout by Stripe</p>
      {error && <Banner tone="danger" title="Not paid">{error}</Banner>}
    </div>
  );
}
