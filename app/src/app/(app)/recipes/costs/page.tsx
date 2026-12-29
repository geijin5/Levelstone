import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { recipeCosts } from "@/lib/services/recipe-costs";
import { EmptyState, Table, TBody, Td, Th, THead, Tr, cn, formatMoney } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { NoAccess } from "@/components/app/missing";
import { can } from "@/lib/auth/permissions";
import { Card } from "@/components/ui";
import { PriceSuggest } from "./price-suggest";

export const metadata: Metadata = { title: "Recipe costs" };

async function Body() {
  const { db, company } = await appContext();
  if (company.role === "staff") return <NoAccess what="recipe costs" />;
  const all = await recipeCosts(db, company.id);
  const rows = all.filter((r) => r.lines.length || r.price_cents != null);
  const without = all.length - rows.length;
  if (!rows.length) return <EmptyState title="No costs on any card yet" body="Open a recipe card and tap “Add what it costs to make”." />;
  return (
    <div className="flex max-w-4xl flex-col gap-3">
      <Table aria-label="Recipe costs, lowest margin first">
        <THead><Tr><Th>Recipe</Th><Th className="text-right">Costs</Th><Th className="text-right">Sells for</Th><Th className="text-right">Left on each</Th></Tr></THead>
        <TBody>
          {rows.map((r) => (
            <Tr key={r.id}>
              <Td><Link href={`/recipes/${r.id}`} className="text-accent underline">{r.name}</Link>{r.size && <span className="text-muted"> · {r.size}</span>}</Td>
              <Td className="text-right tabular-nums">{formatMoney(Math.round(r.cost_cents))}{!r.complete && <span className="block text-xs text-warning">some costs missing</span>}</Td>
              <Td className="text-right tabular-nums">{r.price_cents == null ? <span className="text-muted">—</span> : formatMoney(r.price_cents)}</Td>
              <Td className={cn("text-right font-semibold tabular-nums", r.margin_pct != null && r.margin_pct < 60 && "text-danger")}>{r.margin_pct == null ? <span className="font-normal text-muted">—</span> : `${formatMoney(r.profit_cents!)} (${r.margin_pct}%)`}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
      <Card title="Price suggestions" className="mt-4"><PriceSuggest rows={rows} canWrite={can(company.role, "write")} /></Card>
      <p className="text-sm text-muted">Margins under 60% are in red. Stock costs come from <Link href="/stock/profit" className="text-accent underline">Profit per item</Link>, so a supplier’s price change shows here as soon as you update it.{without > 0 && ` ${without} ${without === 1 ? "card has" : "cards have"} no costs yet.`}</p>
    </div>
  );
}

export default function RecipeCostsPage() {
  return (
    <>
      <PageHeader title="Recipe costs" description="What each drink and sundae costs to make, and what’s left from its price." />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense></PageBody>
    </>
  );
}
