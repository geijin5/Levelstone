import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { getRule } from "@/lib/services/banking";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { Missing, NoAccess } from "@/components/app/missing";
import { RuleForm } from "../rule-form";
import { ruleFormData } from "../form-data";

export const metadata: Metadata = { title: "Edit bank rule" };
type P = Promise<{ id: string }>;

async function Loaded({ params }: { params: P }) {
  const { db, company, today } = await appContext();
  const { id } = await params;
  if (!can(company.role, "write")) return <NoAccess what="edit bank rules" back={{ href: "/banking/rules", label: "Bank rules" }} />;
  const rule = isUuid(id) ? await getRule(db, company.id, id) : null;
  if (!rule) return <Missing what="rule" back={{ href: "/banking/rules", label: "Bank rules" }} />;
  return (
    <>
      <PageHeader title={rule.name} description={`Rule ${rule.priority} · ${rule.is_active ? "on" : "off"}`} />
      <PageBody>
        <RuleForm
          data={await ruleFormData(db, company.id, today)}
          initial={{
            id: rule.id, name: rule.name, direction: rule.direction, bankAccountIds: rule.bank_account_ids, matchMode: rule.match_mode,
            conditions: rule.conditions, action: rule.actions.action, splits: rule.actions.splits, contactId: rule.actions.contactId,
            memo: rule.actions.memo, autoConfirm: rule.auto_confirm,
          }}
        />
      </PageBody>
    </>
  );
}

export default function EditRulePage({ params }: { params: P }) {
  return <Suspense fallback={<div role="status" aria-busy="true" aria-label="Loading" className="h-96 animate-pulse bg-surface" />}><Loaded params={params} /></Suspense>;
}
