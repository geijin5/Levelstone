import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listAccounts } from "@/lib/services/lists";
import { pendingDeposits } from "@/lib/services/sales";
import { NoAccess } from "@/components/app/missing";
import { TYPE_LABEL } from "@/components/app/txn-view";
import { DepositForm } from "./deposit-form";

export const metadata: Metadata = { title: "Bank deposit" };

async function Loaded() {
  const { db, company, today } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="record deposits" back={{ href: "/sales", label: "Sales" }} />;
  const [pending, accounts] = await Promise.all([pendingDeposits(db, company.id), listAccounts(db, company.id)]);
  return (
    <DepositForm
      today={today}
      banks={accounts.filter((a) => a.account_type === "bank").map((a) => ({ id: a.id, name: a.name }))}
      pending={pending.map((p) => ({ id: p.id, kind: TYPE_LABEL[p.txn_type] ?? p.txn_type, number: p.doc_number, date: p.txn_date, customer: p.contact, method: p.method, cents: p.total_cents }))}
    />
  );
}

export default function NewDepositPage() {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded /></Suspense>;
}
