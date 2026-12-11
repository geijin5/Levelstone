"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Select, useToast } from "@/components/ui";
import { matchPayoutDepositAction, recordPayoutAction } from "@/lib/actions/square-payouts";

/** record a payout as a transfer into the account its deposit is in, or one you choose */
export function RecordPayout({ lineId, depositAccountId, banks, label }: { lineId: string; depositAccountId: string | null; banks: { id: string; name: string }[]; label: string }) {
  const router = useRouter();
  const toast = useToast();
  const [to, setTo] = React.useState(depositAccountId ?? "");
  const [error, setError] = React.useState<string | undefined>();
  const [pending, start] = React.useTransition();
  const go = () => {
    if (!to) return setError("Choose the bank account");
    setError(undefined);
    start(async () => {
      const r = await recordPayoutAction(lineId, to);
      if (!r.ok) return setError(r.message);
      toast({ tone: "success", title: "Recorded as a transfer", description: `${label} to ${banks.find((b) => b.id === to)?.name}` });
      router.refresh();
    });
  };
  if (depositAccountId) return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" loading={pending} onClick={go}>Record the transfer<span className="sr-only">: {label}</span></Button>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
  return (
    <div className="flex flex-wrap items-end justify-end gap-2">
      <Field label={`Bank account for ${label}`} hideLabel error={error} className="w-44">
        <Select value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Paid into…</option>
          {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
      </Field>
      <Button size="sm" variant="secondary" loading={pending} onClick={go}>Record<span className="sr-only"> {label} as a transfer</span></Button>
    </div>
  );
}

export function MatchDeposit({ depositLineId, transferId, label }: { depositLineId: string; transferId: string; label: string }) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = React.useState<string | undefined>();
  const [pending, start] = React.useTransition();
  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" loading={pending} onClick={() => start(async () => {
        const r = await matchPayoutDepositAction(depositLineId, transferId);
        if (!r.ok) return setError(r.message);
        toast({ tone: "success", title: "Deposit matched", description: label });
        router.refresh();
      })}>Match the deposit<span className="sr-only">: {label}</span></Button>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
