import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { listAccounts, listContacts, listPaymentMethods } from "@/lib/services/lists";
import { openInvoices } from "@/lib/services/transactions";
import { formatMoney } from "@/components/ui";
import { PaymentForm } from "./payment-form";

export const metadata: Metadata = { title: "Receive payment" };
type SP = Promise<{ customer?: string; invoice?: string }>;

async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const sp = await searchParams;
  const [customers, methods, accounts] = await Promise.all([
    listContacts(db, company.id, { kind: "customer", today }),
    listPaymentMethods(db, company.id),
    listAccounts(db, company.id),
  ]);
  const deposit = accounts.filter((a) => a.account_type === "bank" || a.system_role === "undeposited_funds");
  const preset = customers.find((c) => c.id === sp.customer)?.id ?? null;
  const open = preset ? await openInvoices(db, company.id, preset) : [];
  return (
    <PaymentForm
      customers={customers.map((c) => ({ value: c.id, label: c.display_name, hint: c.open_cents ? `owes ${formatMoney(c.open_cents)}` : undefined }))}
      methods={methods}
      depositAccounts={deposit.map((a) => ({ id: a.id, name: a.name }))}
      defaultDepositId={deposit.find((a) => a.system_role === "undeposited_funds")?.id ?? deposit[0]?.id}
      today={today}
      presetCustomerId={preset}
      presetInvoiceId={open.some((i) => i.id === sp.invoice) ? sp.invoice! : null}
      presetOpen={open}
      customerEmails={Object.fromEntries(customers.map((c) => [c.id, c.emails ?? []]))}
    />
  );
}

export default function NewPaymentPage({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}>
      <Loaded searchParams={searchParams} />
    </Suspense>
  );
}
