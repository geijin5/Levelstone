import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { assertCan } from "@/lib/auth/permissions";
import { listChecklists } from "@/lib/services/checklists";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { SetupLists } from "./setup-lists";

export const metadata: Metadata = { title: "Edit checklists" };

async function Body() {
  const { db, company } = await appContext();
  assertCan(company.role, "write");
  return <SetupLists lists={await listChecklists(db, company.id)} />;
}

export default function SetupPage() {
  return (
    <>
      <PageHeader title="Edit checklists" description={<>Jobs for each list, and the range a reading should be in. <Link href="/checklists" className="underline">Back to today</Link></>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense></PageBody>
    </>
  );
}
