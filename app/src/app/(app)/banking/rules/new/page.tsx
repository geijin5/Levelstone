import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { NoAccess } from "@/components/app/missing";
import { RuleForm } from "../rule-form";
import { ruleFormData } from "../form-data";

export const metadata: Metadata = { title: "New bank rule" };

async function Loaded() {
  const { db, company, today } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="create bank rules" back={{ href: "/banking/rules", label: "Bank rules" }} />;
  return <RuleForm data={await ruleFormData(db, company.id, today)} />;
}

export default function NewRulePage() {
  return (
    <>
      <PageHeader title="New bank rule" description="Say which lines it's for and how to file them" />
      <PageBody><Suspense fallback={<div role="status" aria-busy="true" aria-label="Loading" className="h-96 animate-pulse rounded-lg bg-surface" />}><Loaded /></Suspense></PageBody>
    </>
  );
}
