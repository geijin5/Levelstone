import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { listAccounts } from "@/lib/services/lists";
import { DETAIL_TYPES } from "@/lib/services/accounting";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { AccountForm } from "../account-form";
import { TYPE_GROUPS } from "../form-data";

export const metadata: Metadata = { title: "New account" };

async function Form() {
  const { db, company, today } = await appContext();
  const parents = (await listAccounts(db, company.id)).map((a) => ({ id: a.id, name: a.name, account_type: a.account_type }));
  return (
    <AccountForm
      id={null}
      initial={{ name: "", number: "", accountType: "", detailType: "", parentId: "", description: "" }}
      groups={TYPE_GROUPS}
      detailTypes={DETAIL_TYPES}
      parents={parents}
      lockedType={null}
      today={today}
    />
  );
}

export default function NewAccountPage() {
  return (
    <>
      <PageHeader title="New account" description="Add a place to track money: a bank account, a loan, a kind of income or expense." />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Form /></Suspense></PageBody>
    </>
  );
}
