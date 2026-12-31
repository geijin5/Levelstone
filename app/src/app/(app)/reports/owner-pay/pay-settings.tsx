"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, Checkbox, Field, MoneyInput, formatMoney, useToast } from "@/components/ui";
import { savePaySettingsAction } from "./actions";

export function PaySettings({ cushion, suggested, set, countOwed }: { cushion: number; suggested: number; set: boolean; countOwed: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [c, setC] = React.useState<number | null>(set ? cushion : null);
  const [owed, setOwed] = React.useState(countOwed);
  const [err, setErr] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  return (
    <form aria-label="Pay planner settings" className="flex flex-col gap-3" onSubmit={async (ev) => {
      ev.preventDefault();
      setBusy(true);
      const r = await savePaySettingsAction({ cushion: c == null ? null : c / 100, countOwed: owed });
      setBusy(false);
      if (!r.ok) return setErr(r.message);
      setErr(null);
      toast({ tone: "success", title: "Saved" });
      router.refresh();
    }}>
      <Field label="Always leave in the bank" error={err ?? undefined}
        help={suggested ? `Empty: a month of your fixed costs, ${formatMoney(suggested)}` : "Empty: nothing extra. Add fixed costs on Break-even for a starting figure"}>
        <MoneyInput value={c} onValueChange={setC} placeholder={suggested ? (suggested / 100).toFixed(2) : "0.00"} />
      </Field>
      <Checkbox checked={owed} onCheckedChange={(v) => setOwed(v === true)} label="Count invoices customers owe in the next 30 days" />
      <Button type="submit" size="sm" className="self-start" loading={busy}>Save</Button>
    </form>
  );
}
