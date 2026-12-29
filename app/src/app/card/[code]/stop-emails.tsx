"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { stopEmailsAction } from "./actions";

export function StopEmails({ code }: { code: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return <Button variant="ghost" size="sm" loading={busy} onClick={async () => {
    setBusy(true);
    await stopEmailsAction(code);
    setBusy(false);
    router.refresh();
  }}>Stop emails</Button>;
}
