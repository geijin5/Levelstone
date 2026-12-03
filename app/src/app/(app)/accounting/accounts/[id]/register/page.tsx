import { Missing } from "@/components/app/missing";
import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { isIsoDate, isUuid } from "@/lib/util/periods";
import { ACCOUNT_TYPE_LABEL } from "@/lib/services/lists";
import { accountRegister, BALANCE_SHEET_TYPES } from "@/lib/services/accounting";
import { Amount, Button, EmptyState, Field, Input, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { txnHref } from "@/components/app/txn-view";

export const metadata: Metadata = { title: "Account register" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string }> };

const TYPE: Record<string, string> = { invoice: "Invoice", payment: "Payment", journal_entry: "Journal entry", transfer: "Transfer", deposit: "Deposit", bill: "Bill", expense: "Expense", check: "Check" };
/** words for the two money columns, in the account's own terms */
function columns(type: string): [string, string] {
  if (type === "bank" || type === "other_current_asset" || type === "fixed_asset" || type === "other_asset") return ["Money in", "Money out"];
  if (type === "credit_card") return ["Charges", "Payments"];
  if (type === "accounts_receivable") return ["Charged", "Received"];
  if (["accounts_payable", "other_current_liability", "long_term_liability"].includes(type)) return ["Increase", "Decrease"];
  return ["Increase", "Decrease"];
}

async function Register({ params, searchParams }: Props) {
  const [{ db, company }, { id }, sp] = await Promise.all([appContext(), params, searchParams]);
  if (!isUuid(id)) return <Missing what="account" back={{ href: "/accounting/accounts", label: "Chart of accounts" }} />;
  const from = isIsoDate(sp.from) ? sp.from : undefined;
  const to = isIsoDate(sp.to) ? sp.to : undefined;
  const reg = await accountRegister(db, company.id, id, { from, to });
  if (!reg) return <Missing what="account" back={{ href: "/accounting/accounts", label: "Chart of accounts" }} />;
  const a = reg.account;
  const [inLabel, outLabel] = columns(a.account_type);
  const balanceSheet = BALANCE_SHEET_TYPES.has(a.account_type);
  return (
    <>
      <PageHeader
        title={a.name}
        description={<>{ACCOUNT_TYPE_LABEL[a.account_type]} · {a.detail_type}{!a.is_active && " · inactive"}</>}
        actions={<>
          <Link href={`/accounting/accounts/${a.id}/edit`} className={buttonStyles({ variant: "secondary" })}>Edit account</Link>
          <Link href={balanceSheet ? "/reports/balance-sheet" : "/reports/profit-and-loss"} className={buttonStyles({ variant: "secondary" })}>Run report</Link>
        </>}
      />
      <PageBody className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <form className="flex flex-wrap items-end gap-3" aria-label="Filter by date">
            <Field label="From"><Input type="date" name="from" defaultValue={from} className="num" /></Field>
            <Field label="To"><Input type="date" name="to" defaultValue={to} className="num" /></Field>
            <Button type="submit" variant="secondary">Apply</Button>
            {(from || to) && <Link href={`/accounting/accounts/${a.id}/register`} className="self-center text-sm text-accent hover:underline">Clear dates</Link>}
          </form>
          <div className="text-right">
            <div className="text-xs text-muted">{balanceSheet ? "Ending balance" : "Total for these dates"}</div>
            <Amount cents={balanceSheet ? reg.ending : reg.ending - reg.opening} className="text-xl font-bold" />
          </div>
        </div>
        {reg.rows.length === 0 ? (
          <EmptyState title={from || to ? "Nothing in these dates" : "No transactions yet"} body={from || to ? "Try a wider date range." : "Transactions that use this account show up here, newest at the bottom, with a running balance."} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table density="compact">
              <THead><tr>
                <Th>Date</Th><Th>Type</Th><Th>No.</Th><Th>Name</Th><Th className="max-md:hidden">Account</Th><Th className="max-lg:hidden">Memo</Th>
                <Th numeric>{inLabel}</Th><Th numeric>{outLabel}</Th><Th><abbr title="Cleared or reconciled">C/R</abbr></Th><Th numeric>Balance</Th>
              </tr></THead>
              <TBody>
                {from && balanceSheet && (
                  <Tr><Td colSpan={9} className="text-muted">Balance before {formatDate(from)}</Td><Td numeric><Amount cents={reg.opening} /></Td></Tr>
                )}
                {reg.rows.map((r, i) => (
                  <Tr key={`${r.transaction_id}-${i}`}>
                    <Td className="num whitespace-nowrap">{formatDate(r.txn_date)}</Td>
                    <Td><Link href={txnHref(r.txn_type, r.transaction_id)} className="text-accent hover:underline">{TYPE[r.txn_type] ?? r.txn_type}</Link></Td>
                    <Td className="num text-muted">{r.doc_number}</Td>
                    <Td className="max-w-48 truncate">{r.contact}</Td>
                    <Td className="max-w-48 truncate text-muted max-md:hidden">{r.other_account}</Td>
                    <Td className="max-w-64 truncate text-muted max-lg:hidden">{r.memo}</Td>
                    <Td numeric>{r.increase_cents ? <Amount cents={r.increase_cents} /> : ""}</Td>
                    <Td numeric>{r.decrease_cents ? <Amount cents={r.decrease_cents} /> : ""}</Td>
                    <Td className="text-muted">{r.cleared === "reconciled" ? <abbr title="Reconciled">R</abbr> : r.cleared === "cleared" ? <abbr title="Cleared">C</abbr> : ""}</Td>
                    <Td numeric>{balanceSheet ? <Amount cents={r.balance_cents} /> : <Amount cents={r.balance_cents - reg.opening} />}</Td>
                  </Tr>
                ))}
              </TBody>
              <TFoot><tr><Td colSpan={9}>{balanceSheet ? "Ending balance" : "Total"}</Td><Td numeric><Amount cents={balanceSheet ? reg.ending : reg.ending - reg.opening} /></Td></tr></TFoot>
            </Table>
          </div>
        )}
      </PageBody>
    </>
  );
}

export default function RegisterPage(props: Props) {
  return <Suspense fallback={<PageBody><TableSkeleton rows={10} /></PageBody>}><Register {...props} /></Suspense>;
}
