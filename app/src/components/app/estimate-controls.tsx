"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileText, XCircle } from "lucide-react";
import { Banner, Button, ConfirmDialog, useToast } from "@/components/ui";
import { convertToInvoice, markEstimate } from "@/app/(app)/sales/actions";

/** S23: mark an estimate accepted or declined, or turn it into an invoice */
export function EstimateControls({ id, status, label, total }: { id: string; status: string; label: string; total: string }) {
  const router = useRouter();
  const toast = useToast();
  const [confirm, setConfirm] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();

  function mark(next: "pending" | "accepted" | "rejected") {
    start(async () => {
      const r = await markEstimate(id, next);
      if (!r.ok) return toast({ title: "Nothing changed", description: r.message, tone: "danger" });
      toast({ title: next === "accepted" ? "Marked accepted" : next === "rejected" ? "Marked declined" : "Back to pending", tone: "success" });
      router.refresh();
    });
  }

  function convert() {
    setError(null);
    start(async () => {
      const r = await convertToInvoice(id);
      if (r && !r.ok) setError(r.message);
    });
  }

  return (
    <>
      {status === "pending" && (
        <>
          <Button variant="secondary" onClick={() => mark("accepted")} disabled={pending}><CheckCircle2 aria-hidden className="size-4" />Mark accepted</Button>
          <Button variant="ghost" onClick={() => mark("rejected")} disabled={pending}><XCircle aria-hidden className="size-4" />Mark declined</Button>
        </>
      )}
      {status === "rejected" && <Button variant="secondary" onClick={() => mark("pending")} disabled={pending}>Back to pending</Button>}
      {(status === "pending" || status === "accepted") && (
        <Button variant={status === "accepted" ? "primary" : "secondary"} onClick={() => { setError(null); setConfirm(true); }} disabled={pending}>
          <FileText aria-hidden className="size-4" />Convert to invoice
        </Button>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        loading={pending}
        title={`Turn ${label} into an invoice?`}
        confirmLabel="Make the invoice"
        onConfirm={convert}
        body={
          <div className="flex flex-col gap-3">
            <p>A new invoice for {total}, dated today, with the same lines, discount, shipping and message. It goes into your books and the customer owes it; nothing is emailed until you send it.</p>
            {error && <Banner tone="danger" title="No invoice made">{error}</Banner>}
          </div>
        }
      />
    </>
  );
}
