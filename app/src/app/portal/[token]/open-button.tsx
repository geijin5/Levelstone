"use client";
import * as React from "react";
import { Button } from "@/components/ui";
import { openPortalInvoice } from "./actions";

export function OpenInvoice({ token, id, label, pay }: { token: string; id: string; label: string; pay: boolean }) {
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button size="sm" variant={pay ? "primary" : "secondary"} loading={pending} onClick={() => start(async () => { const r = await openPortalInvoice(token, id); if (r) setError(r.message); })}>
        {pay ? "View and pay" : "View"}<span className="sr-only"> {label}</span>
      </Button>
      {error && <span role="alert" className="text-xs text-danger">{error}</span>}
    </span>
  );
}
