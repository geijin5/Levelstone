import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { NoAccess } from "@/components/app/missing";
import { RuleForm } from "../rule-form";
import { ruleFormData } from "../form-data";

export const metadata: Metadata = { title: "New bank rule" };

type SP = Promise<{ text?: string; direction?: string; name?: string }>;

async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="create bank rules" back={{ href: "/banking/rules", label: "Bank rules" }} />;
  const sp = await searchParams;
  const text = sp.text?.trim().slice(0, 200);
  const preset = text ? { text, name: sp.name?.trim().slice(0, 100) || text.slice(0, 100), direction: sp.direction === "in" ? ("in" as const) : ("out" as const) } : undefined;
  return <RuleForm data={await ruleFormData(db, company.id, today)} preset={preset} />;
}

export default function NewRulePage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="New bank rule" description="Say which lines it's for and how to file them" />
      <PageBody><Suspense fallback={<div role="status" aria-busy="true" aria-label="Loading" className="h-96 animate-pulse rounded-lg bg-surface" />}><Loaded searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
