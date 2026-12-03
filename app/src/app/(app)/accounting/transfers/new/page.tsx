import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { listAccounts } from "@/lib/services/lists";
import { TRANSFER_TYPES } from "@/lib/services/accounting";
import { TransferForm } from "./transfer-form";

export const metadata: Metadata = { title: "Transfer" };

async function Loaded() {
  const { db, company, today } = await appContext();
  const accounts = (await listAccounts(db, company.id)).filter((a) => TRANSFER_TYPES.has(a.account_type));
  return <TransferForm accounts={accounts.map((a) => ({ id: a.id, name: a.name, balance_cents: a.balance_cents }))} today={today} />;
}

export default function NewTransferPage() {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded /></Suspense>;
}
