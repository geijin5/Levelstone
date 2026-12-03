import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { listAccounts } from "@/lib/services/lists";
import { salesMoneyBar } from "@/lib/services/transactions";
import { profitAndLoss } from "@/lib/services/reports";
import { rangeFor } from "@/lib/util/periods";
import { Card, Skeleton, Stat, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { MoneyBarLinks } from "@/components/app/money-bar-links";

export const metadata: Metadata = { title: "Home" };

async function Dashboard() {
  const { db, company, today } = await appContext();
  const month = rangeFor("this-month", today, company.fiscal_year_start_month);
  const [accounts, bar, pl] = await Promise.all([
    listAccounts(db, company.id),
    salesMoneyBar(db, company.id, today),
    profitAndLoss(db, company.id, month.from, month.to),
  ]);
  const banks = accounts.filter((a) => a.account_type === "bank");
  const holding = accounts.find((a) => a.system_role === "undeposited_funds");
  const income = pl.rows.find((r) => r.kind === "total" && r.label === "Total income");
  const expenses = pl.rows.find((r) => r.kind === "total" && r.label === "Total expenses");
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card title="Money owed to you" className="lg:col-span-3" action={<Link href="/sales/invoices/new" className={buttonStyles({ size: "sm" })}>New invoice</Link>}>
        <MoneyBarLinks
          base="/sales"
          active={null}
          segments={[
            { key: "overdue", label: "overdue", count: bar.overdue_n, cents: Number(bar.overdue_c), filter: "overdue" },
            { key: "open", label: "not due yet", count: bar.open_n, cents: Number(bar.open_c), filter: "open" },
            { key: "paid", label: "paid in the last 30 days", count: bar.paid_n, cents: Number(bar.paid_c), filter: "paid" },
          ]}
        />
      </Card>
      <Card title="Bank accounts (in your books)">
        <ul className="flex flex-col gap-4">
          {banks.map((b) => <li key={b.id}><Stat label={b.name} cents={b.balance_cents} /></li>)}
          {holding && holding.balance_cents !== 0 && (
            <li><Stat label="Payments not yet deposited" cents={holding.balance_cents} hint={<Link href="/sales/deposits/new" className="text-accent hover:underline">Record a deposit</Link>} /></li>
          )}
        </ul>
      </Card>
      <Card title="This month" action={<Link href="/reports/profit-and-loss?preset=this-month" className="text-sm text-accent hover:underline">Profit and loss</Link>}>
        <div className="flex flex-col gap-4">
          <Stat label="Net income" cents={pl.netIncome} size="lg" />
          <div className="flex gap-8">
            <Stat label="Income" cents={income?.kind === "total" ? income.cents : 0} />
            <Stat label="Expenses" cents={expenses?.kind === "total" ? expenses.cents : 0} />
          </div>
        </div>
      </Card>
      <Card title="Get things done">
        <ul className="flex flex-col gap-2 text-sm">
          <li><Link href="/sales/invoices/new" className="text-accent hover:underline">Create an invoice</Link></li>
          <li><Link href="/sales/payments/new" className="text-accent hover:underline">Record a payment you received</Link></li>
          <li><Link href="/reports/balance-sheet" className="text-accent hover:underline">See what you own and owe</Link></li>
          <li><Link href="/accounting/accounts" className="text-accent hover:underline">Look through your accounts</Link></li>
        </ul>
      </Card>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="grid gap-6 lg:grid-cols-3">
      <Skeleton className="h-36 lg:col-span-3" /><Skeleton className="h-48" /><Skeleton className="h-48" /><Skeleton className="h-48" />
    </div>
  );
}

export default function HomePage() {
  return (
    <>
      <PageHeader title="Home" />
      <PageBody><Suspense fallback={<DashboardSkeleton />}><Dashboard /></Suspense></PageBody>
    </>
  );
}
