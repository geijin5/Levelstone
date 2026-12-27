"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, useToast } from "@/components/ui";
import { depositInvoiceAction, finalInvoiceAction, setStatusAction } from "../actions";

export function OrderButtons({ id, status, canDeposit, canFinal, hasDeposit }: { id: string; status: string; canDeposit: boolean; canFinal: boolean; hasDeposit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  const go = async (k: string, p: () => Promise<{ ok: boolean; message?: string; data?: unknown }>, open?: boolean, done?: string) => {
    setBusy(k);
    const r = await p();
    setBusy(null);
    if (!r.ok) return toast({ tone: "danger", title: (r as { message: string }).message });
    if (done) toast({ tone: "success", title: done });
    if (open && typeof r.data === "string") router.push(`/sales/invoices/${r.data}`); else router.refresh();
  };
  return (
    <div className="flex flex-wrap gap-2 pt-1">
      {canDeposit && <Button loading={busy === "dep"} onClick={() => go("dep", () => depositInvoiceAction(id), true, "Deposit invoice made: send it from here")}>Make the deposit invoice</Button>}
      {canFinal && <Button variant={canDeposit ? "secondary" : "primary"} loading={busy === "fin"} onClick={() => go("fin", () => finalInvoiceAction(id), true, hasDeposit ? "Final invoice made, with the deposit taken off" : "Final invoice made")}>Make the final invoice</Button>}
      {status === "open" && <Button variant="ghost" loading={busy === "cancel"} onClick={() => { if (confirm("Cancel this order? Invoices already made stay as they are: void them separately if needed.")) void go("cancel", () => setStatusAction(id, "cancelled"), false, "Order cancelled"); }}>Cancel the order</Button>}
      {status === "cancelled" && <Button variant="secondary" loading={busy === "reopen"} onClick={() => go("reopen", () => setStatusAction(id, "open"), false, "Order reopened")}>Reopen</Button>}
    </div>
  );
}
