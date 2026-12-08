"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { Banner, Button, useToast } from "@/components/ui";
import { closeMonthAction } from "./actions";

export function CloseButton({ month, label, disabled }: { month: string; label: string; disabled: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  return (
    <div className="flex flex-col gap-2">
      {error && <Banner tone="danger" title="Not closed">{error}</Banner>}
      <div>
        <Button disabled={disabled} loading={pending} onClick={() => start(async () => {
          if (!confirm(`Lock the books through the end of ${label}? Nobody can change anything dated on or before then, unless an admin opens them again in Settings.`)) return;
          setError(null);
          const r = await closeMonthAction(month);
          if (!r.ok) { setError(r.message); return; }
          toast({ tone: "success", title: `${label} is closed` });
          router.refresh();
        })}><Lock aria-hidden className="size-4" />Close {label}</Button>
      </div>
    </div>
  );
}
