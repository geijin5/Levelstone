"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, useToast } from "@/components/ui";
import { openRunAction, seasonStarterAction, starterAction } from "./actions";

export function OpenButton({ checklistId, locationId }: { checklistId: string; locationId: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button size="sm" loading={busy} onClick={async () => {
      setBusy(true);
      const r = await openRunAction(checklistId, locationId);
      if (!r.ok) { setBusy(false); return toast({ tone: "danger", title: r.message }); }
      router.push(`/checklists/runs/${r.data}`);
    }}>Start</Button>
  );
}

export function StarterButton() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button loading={busy} onClick={async () => {
      setBusy(true);
      const r = await starterAction();
      setBusy(false);
      if (!r.ok) return toast({ tone: "danger", title: r.message });
      toast({ tone: "success", title: "Opening and Closing lists added" });
      router.refresh();
    }}>Add opening and closing lists</Button>
  );
}

export function SeasonStarterButton() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button size="sm" variant="secondary" loading={busy} onClick={async () => {
      setBusy(true);
      const r = await seasonStarterAction();
      setBusy(false);
      if (!r.ok) return toast({ tone: "danger", title: r.message });
      toast({ tone: "success", title: "End of season and Reopening lists added" });
      router.refresh();
    }}>Add end-of-season and reopening lists</Button>
  );
}
