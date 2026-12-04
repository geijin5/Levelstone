"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, ConfirmDialog, useToast } from "@/components/ui";
import { undoAction } from "../actions";

export function UndoButton({ id, label }: { id: string; label: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" aria-label={`Undo reconciliation: ${label}`} onClick={() => setOpen(true)}>Undo</Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        loading={busy}
        title="Undo this reconciliation?"
        body="Its lines stay ticked but are no longer reconciled, so they can be changed again. An adjustment it added stays in your books; void it if you no longer want it."
        confirmLabel="Undo reconciliation"
        destructive
        onConfirm={async () => {
          setBusy(true);
          const r = await undoAction(id);
          setBusy(false);
          setOpen(false);
          if (!r.ok) toast({ tone: "danger", title: "Not undone", description: r.message });
          else { toast({ tone: "success", title: "Reconciliation undone" }); router.refresh(); }
        }}
      />
    </>
  );
}
