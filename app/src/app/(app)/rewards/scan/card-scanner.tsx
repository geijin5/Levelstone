"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { BarcodeScanner } from "@/components/app/barcode-scanner";
import { Banner } from "@/components/ui";
import { scanCardAction } from "../actions";

/** point the camera at a customer's card: its member opens */
export function CardScanner() {
  const router = useRouter();
  const [msg, setMsg] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="flex flex-col gap-3">
      <BarcodeScanner paused={busy} onCode={async (text) => {
        setBusy(true); setMsg(null);
        const r = await scanCardAction(text);
        setBusy(false);
        if (!r.ok) return setMsg(r.message);
        if (!r.data) return setMsg("That isn’t one of your rewards cards. Find them by name below.");
        router.push(`/rewards/${r.data}`);
      }} />
      {msg && <Banner tone="warning" title={msg} />}
    </div>
  );
}
