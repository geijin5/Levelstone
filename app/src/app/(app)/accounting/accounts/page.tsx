import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { ACCOUNT_TYPE_LABEL, listAccounts } from "@/lib/services/lists";
import { BALANCE_SHEET_TYPES } from "@/lib/services/accounting";
import { Amount, Banner, Table, TBody, Td, Th, THead, Tr, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { AccountRowMenu } from "./row-menu";

export const metadata: Metadata = { title: "Chart of accounts" };
type SP = Promise<{ inactive?: string; saved?: string }>;

async function Accounts({ searchParams }: { searchParams: SP }) {
  const [{ db, company }, sp] = await Promise.all([appContext(), searchParams]);
  const showInactive = sp.inactive === "1";
  const rows = await listAccounts(db, company.id, { includeInactive: showInactive });
  const saved = isUuid(sp.saved) ? rows.find((r) => r.id === sp.saved) : undefined;
  const canWrite = can(company.role, "write");
  return (
    <div className="flex flex-col gap-4">
      {saved && <Banner tone="success" title={`${saved.name} saved`}>It’s ready to use on transactions.</Banner>}
      <div className="flex justify-end">
        <Link href={showInactive ? "/accounting/accounts" : "/accounting/accounts?inactive=1"} className="text-sm text-accent hover:underline">
          {showInactive ? "Hide inactive accounts" : "Show inactive accounts"}
        </Link>
      </div>
      <div className="rounded-lg border border-border">
        <Table density="compact">
          <THead><tr><Th>Number</Th><Th>Name</Th><Th>Type</Th><Th className="max-md:hidden">Detail type</Th><Th numeric>Balance</Th><Th><span className="sr-only">Actions</span></Th></tr></THead>
          <TBody>
            {rows.map((a) => (
              <Tr key={a.id} className={a.is_active ? undefined : "text-muted"}>
                <Td className="num text-muted">{a.number}</Td>
                <Td style={{ paddingLeft: `calc(${a.depth} * 1.25rem + 0.75rem)` }}>
                  <Link href={`/accounting/accounts/${a.id}/register`} className="hover:underline">{a.name}</Link>
                  {a.system_role && <span className="ml-2 rounded-pill bg-neutral-subtle px-2 text-xs text-muted">built in</span>}
                  {!a.is_active && <span className="ml-2 rounded-pill bg-neutral-subtle px-2 text-xs text-muted">inactive</span>}
                </Td>
                <Td className="text-muted">{ACCOUNT_TYPE_LABEL[a.account_type]}</Td>
                <Td className="text-muted max-md:hidden">{a.detail_type}</Td>
                {/* income and expense balances are lifetime totals; the P&L shows them by period */}
                <Td numeric>{BALANCE_SHEET_TYPES.has(a.account_type) ? <Amount cents={a.balance_cents} tone={a.balance_cents ? "default" : "muted"} /> : <span className="text-muted">—</span>}</Td>
                <Td className="text-right"><AccountRowMenu id={a.id} name={a.name} active={a.is_active} builtIn={!!a.system_role} canWrite={canWrite} /></Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
    </div>
  );
}

export default function AccountsPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Chart of accounts" description="Every account in your books. Balance sheet accounts show today's balance." actions={<Link href="/accounting/accounts/new" className={buttonStyles()}>New account</Link>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={12} />}><Accounts searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
