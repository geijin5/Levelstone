import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { Missing, NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { Banner } from "@/components/ui";
import { UserError } from "@/lib/services/lists";
import { nextDate, templateFromTransaction } from "@/lib/services/recurring";
import { ScheduleForm } from "../schedule-form";

export const metadata: Metadata = { title: "Make recurring" };
type SP = Promise<{ from?: string }>;

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  if (!can(company.role, "write")) return <NoAccess what="set up recurring transactions" back={{ href: "/settings/recurring", label: "Recurring" }} />;
  if (!isUuid(sp.from)) return <Missing what="transaction" back={{ href: "/settings/recurring", label: "Recurring" }} />;
  let src;
  try {
    src = await templateFromTransaction(db, company.id, sp.from);
  } catch (e) {
    if (e instanceof UserError) return <Banner tone="danger" title="This can’t repeat">{e.message}</Banner>;
    throw e;
  }
  // the next one: a month after this one (or today, if that's already past)
  let start = nextDate(src.txnDate, "month", 1, null);
  if (start < today) start = today;
  const contact = "customerId" in src.template ? src.template.customerId : null;
  const emails = contact ? (await db.query<{ emails: string[] }>(`select emails from contacts where id = $1 and company_id = $2`, [contact, company.id])).rows[0]?.emails ?? [] : [];
  return (
    <ScheduleForm
      from={sp.from} type={src.type} today={today} canEmail={emails.length > 0}
      defaults={{ name: `${src.label}, monthly`, unit: "month", every: 1, dayOfMonth: null, startDate: start, endDate: null, maxOccurrences: null, autoSend: false }}
    />
  );
}

export default function NewRecurringPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Make recurring" description="Repeat this transaction on a schedule: the same customer or vendor and lines, dated each time it’s made" />
      <PageBody><Suspense fallback={<div aria-busy="true" className="h-96 animate-pulse bg-surface" />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
