import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { ACCOUNT_TYPE_LABEL, listAccounts } from "@/lib/services/lists";
import { Amount, Table, TBody, Td, Th, THead, Tr, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Chart of accounts" };

const BALANCE_SHEET = new Set(["bank", "accounts_receivable", "other_current_asset", "fixed_asset", "other_asset", "accounts_payable", "credit_card", "other_current_liability", "long_term_liability", "equity"]);

async function Accounts() {
  const { db, company } = await appContext();
  const rows = await listAccounts(db, company.id);
  return (
    <div className="rounded-lg border border-border">
      <Table density="compact">
        <THead><tr><Th>Number</Th><Th>Name</Th><Th>Type</Th><Th numeric>Balance</Th><Th><span className="sr-only">Actions</span></Th></tr></THead>
        <TBody>
          {rows.map((a) => (
            <Tr key={a.id}>
              <Td className="num text-muted">{a.number}</Td>
              <Td style={{ paddingLeft: `calc(${a.depth} * 1.25rem + 0.75rem)` }}>
                {a.name}
                {a.system_role && <span className="ml-2 rounded-pill bg-neutral-subtle px-2 text-xs text-muted">built in</span>}
              </Td>
              <Td className="text-muted">{ACCOUNT_TYPE_LABEL[a.account_type]}</Td>
              {/* income and expense balances are lifetime totals; the P&L shows them by period */}
              <Td numeric>{BALANCE_SHEET.has(a.account_type) ? <Amount cents={a.balance_cents} tone={a.balance_cents ? "default" : "muted"} /> : <span className="text-muted">—</span>}</Td>
              <Td className="text-right">
                <Link href={BALANCE_SHEET.has(a.account_type) ? `/reports/balance-sheet` : `/reports/profit-and-loss`} className="text-accent hover:underline">Run report<span className="sr-only"> for {a.name}</span></Link>
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

export default function AccountsPage() {
  return (
    <>
      <PageHeader title="Chart of accounts" description="Every account in your books. Balance sheet accounts show today's balance." actions={<Link href="/accounting/accounts/new" className={buttonStyles({ variant: "secondary" })}>New account</Link>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={12} />}><Accounts /></Suspense></PageBody>
    </>
  );
}
