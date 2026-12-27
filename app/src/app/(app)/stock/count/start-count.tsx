"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { Button, Field, Select, useToast } from "@/components/ui";
import { startCountAction } from "./actions";

export function StartCount({ shops }: { shops: { id: string; name: string }[] }) {
  const router = useRouter();
  const toast = useToast();
  const [at, setAt] = React.useState(shops[0]?.id ?? "");
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="flex flex-wrap items-end gap-2">
      {shops.length > 1 && (
        <Field label="Shop" className="w-48">
          <Select value={at} onChange={(e) => setAt(e.target.value)}>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
        </Field>
      )}
      <Button loading={busy} onClick={async () => {
        setBusy(true);
        const r = await startCountAction(at || null);
        if (!r.ok) { setBusy(false); return toast({ tone: "danger", title: r.message }); }
        router.push(`/stock/count/${r.data}`);
      }}><ClipboardList aria-hidden className="size-4" />Start counting</Button>
    </div>
  );
}
