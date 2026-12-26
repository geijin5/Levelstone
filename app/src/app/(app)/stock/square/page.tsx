import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listStock } from "@/lib/services/stock";
import { stockSquareState } from "@/lib/services/stock-square";
import { EmptyState, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { SquareLinks } from "./square-links";

export const metadata: Metadata = { title: "Square sales and stock" };

async function Loaded() {
  const { db, company } = await appContext();
  const [state, stock] = await Promise.all([stockSquareState(db, company.id), listStock(db, company.id)]);
  if (!state.connections.length) {
    return <EmptyState title="Square isn’t connected" body="Connect Square in Banking first. Then its items can take stock off each time they sell." action={<Link href="/banking/connections" className={buttonStyles()}>Connect Square</Link>} />;
  }
  return <SquareLinks state={state} stock={stock.map((s) => ({ value: s.id, label: s.name, hint: s.unit }))} canWrite={can(company.role, "write")} tz={company.timezone} />;
}

export default function StockSquarePage() {
  return (
    <>
      <PageHeader title="Square sales and stock" description="Tell Levelstone what each Square item uses up, and every sale takes it off your stock" />
      <PageBody><Suspense fallback={<TableSkeleton />}><Loaded /></Suspense></PageBody>
    </>
  );
}
