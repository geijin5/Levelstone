import { Missing } from "@/components/app/missing";
import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { listAccounts } from "@/lib/services/lists";
import { DETAIL_TYPES, getAccount } from "@/lib/services/accounting";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { AccountForm } from "../../account-form";
import { TYPE_GROUPS } from "../../form-data";

export const metadata: Metadata = { title: "Edit account" };

async function Form({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  if (!isUuid(id)) return <Missing what="account" back={{ href: "/accounting/accounts", label: "Chart of accounts" }} />;
  const a = await getAccount(db, company.id, id);
  if (!a) return <Missing what="account" back={{ href: "/accounting/accounts", label: "Chart of accounts" }} />;
  const parents = (await listAccounts(db, company.id)).map((x) => ({ id: x.id, name: x.name, account_type: x.account_type }));
  const lockedType = a.system_role ? "Built-in accounts keep their type." : a.used ? "This account has transactions, so its type is fixed." : null;
  return (
    <>
      <PageHeader title={`Edit ${a.name}`} />
      <PageBody>
        <AccountForm
          id={a.id}
          initial={{ name: a.name, number: a.number ?? "", accountType: a.account_type, detailType: a.detail_type, parentId: a.parent_id ?? "", description: a.description ?? "" }}
          groups={TYPE_GROUPS}
          detailTypes={DETAIL_TYPES}
          parents={parents}
          lockedType={lockedType}
          today={today}
        />
      </PageBody>
    </>
  );
}

export default function EditAccountPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<PageBody><TableSkeleton rows={6} /></PageBody>}><Form {...props} /></Suspense>;
}
