"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, useToast } from "@/components/ui";
import { hideGetStartedAction } from "./get-started-actions";

export function HideGetStarted() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button size="sm" variant="ghost" loading={busy} onClick={async () => {
      setBusy(true);
      const r = await hideGetStartedAction();
      setBusy(false);
      if (!r.ok) return toast({ tone: "danger", title: "Not hidden", description: r.message });
      router.refresh();
    }}>Hide this list</Button>
  );
}
