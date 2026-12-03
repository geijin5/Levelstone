import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { listAccounts, listPaymentMethods } from "@/lib/services/lists";
import { openBills, vendorCredits } from "@/lib/services/purchases";
import { NoAccess } from "@/components/app/missing";
import { PayBillsForm } from "./pay-bills-form";

export const metadata: Metadata = { title: "Pay bills" };
type SP = Promise<{ vendor?: string }>;

/** S31: pay several bills at once, one payment per vendor */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="pay bills" back={{ href: "/expenses", label: "Expenses" }} />;
  const sp = await searchParams;
  const [bills, credits, accounts, methods] = await Promise.all([openBills(db, company.id, today), vendorCredits(db, company.id), listAccounts(db, company.id), listPaymentMethods(db, company.id)]);
  const payFrom = accounts.filter((a) => a.is_active && (a.account_type === "bank" || a.account_type === "credit_card"));
  return (
    <PayBillsForm
      bills={bills}
      credits={credits}
      payFrom={payFrom.map((a) => ({ id: a.id, name: a.name, isCard: a.account_type === "credit_card", balanceCents: a.balance_cents }))}
      methods={methods.map((m) => ({ id: m.id, name: m.name }))}
      today={today}
      vendorId={isUuid(sp.vendor) && bills.some((b) => b.vendor_id === sp.vendor) ? sp.vendor! : null}
    />
  );
}

export default function PayBillsPage({ searchParams }: { searchParams: SP }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded searchParams={searchParams} /></Suspense>;
}
