"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Checkbox, Field, Select, useToast } from "@/components/ui";
import { setAcceptOnlineAction, setMoneyAccountsAction, startPaymentsSetupAction } from "./actions";

export function SetupButton({ label, variant = "primary" }: { label: string; variant?: "primary" | "secondary" }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <div className="flex flex-col items-start gap-3">
      <Button variant={variant} loading={busy} onClick={async () => {
        setBusy(true);
        setError(null);
        const r = await startPaymentsSetupAction(); // on success the browser goes to Stripe
        if (r && !r.ok) { setError(r.message); setBusy(false); }
      }}>{label}</Button>
      {error && <Banner tone="danger" title="Couldn’t open Stripe">{error}</Banner>}
    </div>
  );
}

export function AcceptOnlineToggle({ on }: { on: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="flex flex-col gap-1">
    <Checkbox
      label="Show a Pay button on invoices"
      checked={on}
      disabled={busy}
      onCheckedChange={async (v) => {
        setBusy(true);
        const r = await setAcceptOnlineAction(v === true);
        setBusy(false);
        if (!r.ok) toast({ tone: "danger", title: "Not changed", description: r.message });
        else { toast({ tone: "success", title: v === true ? "Pay button on" : "Pay button off" }); router.refresh(); }
      }}
    />
    <p className="pl-6 text-sm text-muted">Customers pay from the invoice link you send them. Turn this off to stop taking card payments without closing your Stripe account.</p>
    </div>
  );
}

type Opt = { id: string; name: string };

/** which bank account Stripe's payouts land in, and which expense takes its fees */
export function MoneyAccountsForm({ banks, expenses, payout, fee }: { banks: Opt[]; expenses: Opt[]; payout: string; fee: string }) {
  const router = useRouter();
  const toast = useToast();
  const [p, setP] = React.useState(payout);
  const [f, setF] = React.useState(fee);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const changed = p !== payout || f !== fee;
  return (
    <form className="flex flex-col gap-4" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      setError(null);
      const r = await setMoneyAccountsAction({ payoutAccountId: p, feeAccountId: f });
      setBusy(false);
      if (!r.ok) setError({ message: r.message, field: r.field });
      else { toast({ tone: "success", title: "Saved", description: "New payments and payouts use these accounts. Ones already recorded stay where they are." }); router.refresh(); }
    }}>
      <Field label="Stripe pays out to" help="The bank account your Stripe payouts arrive in. Each payout is recorded as a transfer into it, ready to match the line in your bank feed." error={error?.field === "payoutAccountId" ? error.message : undefined}>
        <Select value={p} onChange={(e) => setP(e.target.value)}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
      </Field>
      <Field label="Stripe’s fees go to" help="The expense account each payment’s processing fee is recorded in." error={error?.field === "feeAccountId" ? error.message : undefined}>
        <Select value={f} onChange={(e) => setF(e.target.value)}>{expenses.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
      </Field>
      {error && !error.field && <Banner tone="danger" title="Not saved">{error.message}</Banner>}
      <div><Button type="submit" variant="secondary" loading={busy} disabled={!changed}>Save accounts</Button></div>
    </form>
  );
}
