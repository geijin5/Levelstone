import type { Metadata } from "next";
import { Suspense } from "react";
import { isUuid } from "@/lib/util/periods";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { Missing, NoAccess } from "@/components/app/missing";
import { purchaseFormData } from "../../form-data";
import { PurchaseForm } from "../../purchase-form";

export const metadata: Metadata = { title: "New expense" };
type SP = Promise<{ vendor?: string; saved?: string; paid?: string }>;

/** S32: money already spent, from a bank account or card, or the owner's own money (?paid=own) */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="record expenses" back={{ href: "/expenses", label: "Expenses" }} />;
  const sp = await searchParams;
  const data = await purchaseFormData(db, company.id, today);
  const saved = isUuid(sp.saved)
    ? (await db.query<{ doc_number: string | null; account_id: string | null }>(`select doc_number, account_id from transactions where id = $1 and company_id = $2`, [sp.saved, company.id])).rows[0]
    : null;
  const options = data.payees;
  // "Save and new" after one paid with your own money: the next one starts the same way
  const own = data.payFrom.find((a) => a.own);
  const paidOwn = !!own && (sp.paid === "own" || saved?.account_id === own.id);
  if (sp.paid === "own" && !own) {
    return <Missing what="account" title="First, an account for your own money" back={{ href: "/accounting/accounts/new", label: "Add an account" }} body="Add an equity account named Owner investment. It keeps track of what you pay for the business out of your own pocket." />;
  }
  return (
    <PurchaseForm
      key={isUuid(sp.saved) ? sp.saved : sp.paid === "own" ? "own" : "new"}
      kind="expense"
      data={data}
      presetVendorId={options.some((v) => v.value === sp.vendor) ? sp.vendor! : null}
      presetPayFrom={paidOwn ? own.id : null}
      savedNotice={saved ? `Expense${saved.doc_number ? ` ${saved.doc_number}` : ""} saved. Here's a fresh one.` : null}
    />
  );
}

export default function Page({ searchParams }: { searchParams: SP }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded searchParams={searchParams} /></Suspense>;
}
