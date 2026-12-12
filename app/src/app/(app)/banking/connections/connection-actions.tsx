"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, ConfirmDialog, useToast } from "@/components/ui";
import { disconnectBankAction, refreshBankAction } from "./actions";

/** the buttons on one connection: refresh, sign in again (signInAgain, when it needs it), disconnect */
export function ConnectionActions({ id, name, status, canWrite, canDisconnect, signInAgain }: { id: string; name: string; status: string; canWrite: boolean; canDisconnect: boolean; signInAgain?: React.ReactNode }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState<null | "refresh" | "disconnect">(null);
  const [confirm, setConfirm] = React.useState(false);

  const refresh = async () => {
    setBusy("refresh");
    const r = await refreshBankAction(id);
    setBusy(null);
    if (!r.ok) return toast({ tone: "danger", title: "Not refreshed", description: r.message });
    const d = r.data!;
    if ("added" in d) toast({ tone: "success", title: d.added ? `${d.added} new ${d.added === 1 ? "line" : "lines"} to review` : "Up to date" });
    else toast({ tone: "warning", title: d.skipped === "busy" ? "Already refreshing" : d.skipped === "needs_reauth" ? "Sign in to Square again" : "Couldn’t reach Square", description: d.skipped === "busy" ? "Give it a moment." : undefined });
    router.refresh();
  };

  return (
    <div className="flex flex-wrap gap-2">
      {canWrite && status === "ok" && <Button size="sm" variant="secondary" loading={busy === "refresh"} onClick={refresh} aria-label={`Refresh ${name}`}>Refresh</Button>}
      {signInAgain}
      {canDisconnect && <Button size="sm" variant="ghost" onClick={() => setConfirm(true)} aria-label={`Disconnect ${name}`}>Disconnect</Button>}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        loading={busy === "disconnect"}
        destructive
        title={`Disconnect ${name}?`}
        body="New transactions stop coming in. Every line already brought in stays, and so do the accounts; you can upload statements to them or connect again later."
        confirmLabel="Disconnect"
        onConfirm={async () => {
          setBusy("disconnect");
          const r = await disconnectBankAction(id);
          setBusy(null);
          setConfirm(false);
          if (!r.ok) toast({ tone: "danger", title: "Not disconnected", description: r.message });
          else { toast({ tone: "success", title: "Disconnected" }); router.refresh(); }
        }}
      />
    </div>
  );
}
