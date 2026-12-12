"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, useToast } from "@/components/ui";
import { setGetStartedHiddenAction } from "./get-started-actions";

export function HideGetStarted() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button size="sm" variant="ghost" loading={busy} onClick={async () => {
      setBusy(true);
      const r = await setGetStartedHiddenAction(true);
      setBusy(false);
      if (!r.ok) return toast({ tone: "danger", title: "Not hidden", description: r.message });
      toast({ tone: "success", title: "Checklist hidden", description: "To bring it back, go to Settings and press Show setup checklist." });
      router.refresh();
    }}>Hide this list</Button>
  );
}

/** in Settings, while the list is hidden: puts it back and goes to Home to see it */
export function ShowGetStarted() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button variant="secondary" loading={busy} onClick={async () => {
      setBusy(true);
      const r = await setGetStartedHiddenAction(false);
      setBusy(false);
      if (!r.ok) return toast({ tone: "danger", title: "Not shown", description: r.message });
      router.push("/");
    }}>Show setup checklist</Button>
  );
}
