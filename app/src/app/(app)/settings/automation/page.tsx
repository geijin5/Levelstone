import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getBaseDb } from "@/lib/db/client";
import { recentReminders, remindersOf } from "@/lib/services/reminders";
import { estTaxFigures, estTaxOf, nextInstallment } from "@/lib/services/estimated-tax";
import { weeklyOf } from "@/lib/services/weekly-summary";
import { yearEndRecipients } from "@/lib/services/year-end";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { AutomationForm } from "./automation-form";

export const metadata: Metadata = { title: "Automatic emails" };

async function Loaded() {
  const { db, company, today } = await appContext();
  const c = (await db.query<{ settings: Record<string, unknown>; entity_type: string | null }>(`select settings, entity_type from companies where id = $1`, [company.id])).rows[0];
  const est = estTaxOf(c.settings);
  const inst = nextInstallment(today, c.entity_type);
  const [figures, recent, recipients] = await Promise.all([
    estTaxFigures(db, company.id, inst, est.percent),
    recentReminders(db, company.id),
    yearEndRecipients(await getBaseDb(), company.id),
  ]);
  return (
    <AutomationForm
      reminders={remindersOf(c.settings)}
      weekly={weeklyOf(c.settings).enabled}
      est={est}
      inst={inst}
      figures={figures}
      recent={recent}
      recipients={recipients}
      nonprofit={c.entity_type === "nonprofit"}
      canManage={can(company.role, "manage_company")}
    />
  );
}

export default function AutomationPage() {
  return (
    <>
      <PageHeader title="Automatic emails" description="Reminders to customers about overdue invoices, and to you about your week and quarterly estimated tax." />
      <PageBody><Suspense fallback={<TableSkeleton rows={8} />}><Loaded /></Suspense></PageBody>
    </>
  );
}
