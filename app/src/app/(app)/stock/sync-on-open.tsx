"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { syncOnOpenAction } from "./actions";

/** brings in Square sales since the last look when Stock is opened, then shows the new counts */
export function SyncOnOpen() {
  const router = useRouter();
  const [state, setState] = React.useState<"checking" | "done">("checking");
  React.useEffect(() => {
    let live = true;
    void syncOnOpenAction().then((r) => {
      if (!live) return;
      setState("done");
      if (r.ok && r.data && r.data.moves > 0) router.refresh();
    });
    return () => { live = false; };
  }, [router]);
  return <p aria-live="polite" className="text-xs text-muted">{state === "checking" ? "Checking Square for new sales…" : "Up to date with Square"}</p>;
}
