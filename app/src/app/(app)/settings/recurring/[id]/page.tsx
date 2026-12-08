import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { Missing, NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { getRecurring } from "@/lib/services/recurring";
import { ScheduleForm } from "../schedule-form";

export const metadata: Metadata = { title: "Edit recurring" };
type P = Promise<{ id: string }>;

async function Body({ params }: { params: P }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  if (!can(company.role, "write")) return <NoAccess what="change recurring transactions" back={{ href: "/settings/recurring", label: "Recurring" }} />;
  const r = isUuid(id) ? await getRecurring(db, company.id, id) : null;
  if (!r) return <Missing what="recurring transaction" back={{ href: "/settings/recurring", label: "Recurring" }} />;
  const next = r.next_run_on && r.next_run_on >= today ? r.next_run_on : today;
  return (
    <ScheduleForm
      id={r.id} type={r.txn_type} today={today} canEmail
      defaults={{ name: r.name, unit: r.interval_unit, every: r.interval_every, dayOfMonth: r.day_of_month, startDate: next, endDate: r.end_date, maxOccurrences: r.max_occurrences, autoSend: r.auto_send }}
    />
  );
}

export default function EditRecurringPage({ params }: { params: P }) {
  return (
    <>
      <PageHeader title="Edit recurring" description="Change the name or schedule. To change the lines, make a new one from a corrected transaction." />
      <PageBody><Suspense fallback={<div aria-busy="true" className="h-96 animate-pulse bg-surface" />}><Body params={params} /></Suspense></PageBody>
    </>
  );
}
