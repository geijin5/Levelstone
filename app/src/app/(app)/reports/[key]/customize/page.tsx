import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listAccounts } from "@/lib/services/lists";
import { getPlLayout } from "@/lib/services/pl-layout";
import { mileageSummary } from "@/lib/services/mileage";
import { fiscalYearStart } from "@/lib/services/reports";
import { Missing, NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { PlCustomizeForm, type CustomizeAccount } from "./customize-form";

export const metadata: Metadata = { title: "Customize profit and loss" };
type Params = Promise<{ key: string }>;

const SECTIONS: { label: string; types: string[] }[] = [
  { label: "Income", types: ["income"] },
  { label: "Cost of goods sold", types: ["cost_of_goods_sold"] },
  { label: "Expenses", types: ["expense"] },
  { label: "Other income", types: ["other_income"] },
  { label: "Other expenses", types: ["other_expense"] },
];

async function Body({ params }: { params: Params }) {
  const { key } = await params;
  const back = { href: "/reports/profit-and-loss", label: "Profit and loss" };
  if (key !== "profit-and-loss") return <Missing what="report" back={{ href: "/reports", label: "All reports" }} body="Only the profit and loss can be customized." />;
  const { db, company, today } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="customize reports" back={back} />;
  const [layout, accounts, miles] = await Promise.all([
    getPlLayout(db, company.id),
    listAccounts(db, company.id, { includeInactive: true }),
    mileageSummary(db, company.id, fiscalYearStart(today, company.fiscal_year_start_month), today),
  ]);
  const keep = new Set([...layout.hidden, ...layout.pinned, ...Object.keys(layout.labels)]);
  const sections = SECTIONS.map((s) => ({
    label: s.label,
    accounts: accounts
      .filter((a) => s.types.includes(a.account_type) && (a.is_active || keep.has(a.id)))
      .map((a): CustomizeAccount => ({ id: a.id, parentId: a.parent_id, label: a.number ? `${a.number} ${a.name}` : a.name, depth: a.depth, active: a.is_active })),
  })).filter((s) => s.accounts.length);
  return (
    <>
      <PageHeader title="Customize profit and loss" description="Choose what your profit and loss shows. It’s used on the report, its CSV and the year-end email." />
      <PageBody>
        <PlCustomizeForm layout={layout} sections={sections} mileage={miles} />
      </PageBody>
    </>
  );
}

export default function CustomizePage({ params }: { params: Params }) {
  return <Suspense fallback={<PageBody><TableSkeleton rows={12} /></PageBody>}><Body params={params} /></Suspense>;
}
