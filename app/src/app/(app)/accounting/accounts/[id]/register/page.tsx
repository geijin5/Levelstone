import { Missing } from "@/components/app/missing";
import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { isIsoDate, isUuid } from "@/lib/util/periods";
import { ACCOUNT_TYPE_LABEL } from "@/lib/services/lists";
import { accountRegister, BALANCE_SHEET_TYPES } from "@/lib/services/accounting";
import { Amount, Button, EmptyState, Field, Input, buttonStyles, formatDate, type ComboOption } from "@/components/ui";
import { can } from "@/lib/auth/permissions";
import { DEBIT_NORMAL, listAccounts, listContacts } from "@/lib/services/lists";
import type { Queryable } from "@/lib/db/core";
import { registerEdits } from "@/lib/services/register-edit";
import { RegisterTable } from "./register-table";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { txnHref, TYPE_LABEL } from "@/components/app/txn-view";

export const metadata: Metadata = { title: "Account register" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string; add?: string }> };

/** words for the two money columns, in the account's own terms */
function columns(type: string): [string, string] {
  if (type === "bank" || type === "other_current_asset" || type === "fixed_asset" || type === "other_asset") return ["Money in", "Money out"];
  if (type === "credit_card") return ["Charges", "Payments"];
  if (type === "accounts_receivable") return ["Charged", "Received"];
  if (["accounts_payable", "other_current_liability", "long_term_liability"].includes(type)) return ["Increase", "Decrease"];
  return ["Increase", "Decrease"];
}

/** what an in-place row can point at: every other active account except A/R and A/P (those need a name per line), and every name */
async function registerOptions(db: Queryable, companyId: string, accountId: string, today: string): Promise<{ accounts: ComboOption[]; payees: ComboOption[] }> {
  const [accounts, vendors, customers] = await Promise.all([
    listAccounts(db, companyId, { includeInactive: true }),
    listContacts(db, companyId, { kind: "vendor", today, includeInactive: true }),
    listContacts(db, companyId, { kind: "customer", today, includeInactive: true }),
  ]);
  return {
    accounts: accounts
      .filter((x) => x.id !== accountId && x.account_type !== "accounts_receivable" && x.account_type !== "accounts_payable")
      .map((x) => ({ value: x.id, label: x.name, hint: x.is_active ? ACCOUNT_TYPE_LABEL[x.account_type] : "inactive" })),
    // inactive names stay listed so a row that already has one still shows it
    payees: [
      ...vendors.map((v) => ({ value: v.id, label: v.display_name, group: "Vendors", hint: v.is_active ? undefined : "inactive" })),
      ...customers.map((c) => ({ value: c.id, label: c.display_name, group: "Customers", hint: c.is_active ? undefined : "inactive" })),
    ],
  };
}

async function Register({ params, searchParams }: Props) {
  const [{ db, company, today }, { id }, sp] = await Promise.all([appContext(), params, searchParams]);
  if (!isUuid(id)) return <Missing what="account" back={{ href: "/accounting/accounts", label: "Chart of accounts" }} />;
  const from = isIsoDate(sp.from) ? sp.from : undefined;
  const to = isIsoDate(sp.to) ? sp.to : undefined;
  const reg = await accountRegister(db, company.id, id, { from, to });
  if (!reg) return <Missing what="account" back={{ href: "/accounting/accounts", label: "Chart of accounts" }} />;
  const a = reg.account;
  const [inLabel, outLabel] = columns(a.account_type);
  const balanceSheet = BALANCE_SHEET_TYPES.has(a.account_type);
  const canWrite = can(company.role, "write");
  const canAdd = canWrite && a.is_active && (a.account_type === "bank" || a.account_type === "credit_card");
  const [edits, options] = await Promise.all([
    canWrite ? registerEdits(db, company.id, a.id, [...new Set(reg.rows.map((r) => r.transaction_id))]) : Promise.resolve({}),
    canWrite ? registerOptions(db, company.id, a.id, today) : Promise.resolve({ accounts: [], payees: [] }),
  ]);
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
        {reg.rows.length === 0 && !canAdd ? (
          <EmptyState title={from || to ? "Nothing in these dates" : "No transactions yet"} body={from || to ? "Try a wider date range." : "Transactions that use this account show up here, newest at the bottom, with a running balance."} />
        ) : (
          <RegisterTable
            accountId={a.id}
            accountName={a.name}
            debitNormal={DEBIT_NORMAL.has(a.account_type)}
            rows={reg.rows.map((r, i) => ({
              key: `${r.transaction_id}-${i}`, id: r.transaction_id, href: txnHref(r.txn_type, r.transaction_id), typeLabel: TYPE_LABEL[r.txn_type] ?? r.txn_type,
              date: r.txn_date, docNumber: r.doc_number, contact: r.contact, otherAccount: r.other_account, memo: r.memo,
              increase: r.increase_cents, decrease: r.decrease_cents, cleared: r.cleared, balance: balanceSheet ? r.balance_cents : r.balance_cents - reg.opening,
            }))}
            edits={edits}
            inLabel={inLabel}
            outLabel={outLabel}
            openingRow={from && balanceSheet ? { label: `Balance before ${formatDate(from)}`, cents: reg.opening } : null}
            footLabel={balanceSheet ? "Ending balance" : "Total"}
            footCents={balanceSheet ? reg.ending : reg.ending - reg.opening}
            canWrite={canWrite}
            canAdd={canAdd}
            accounts={options.accounts}
            payees={options.payees}
            today={today}
            autoAdd={sp.add === "1"}
            empty={from || to
              ? { title: "Nothing in these dates", body: "Try a wider date range." }
              : { title: "No transactions yet", body: "Add a row here, or record an expense, deposit or transfer. Everything that uses this account shows up here with a running balance." }}
          />
        )}
      </PageBody>
    </>
  );
}

export default function RegisterPage(props: Props) {
  return <Suspense fallback={<PageBody><TableSkeleton rows={10} /></PageBody>}><Register {...props} /></Suspense>;
}
