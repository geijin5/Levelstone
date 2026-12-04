import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { listAccounts } from "@/lib/services/lists";
import { pendingDeposits } from "@/lib/services/sales";
import { getTransaction } from "@/lib/services/transactions";
import { Missing, NoAccess } from "@/components/app/missing";
import { TYPE_LABEL } from "@/components/app/txn-view";
import { DepositForm } from "../../new/deposit-form";
import { EditPurchase } from "../../../../expenses/edit-purchase";

export const metadata: Metadata = { title: "Edit deposit" };

/** S37 in edit mode */
async function Loaded({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  const view = `/sales/deposits/${id}`;
  const back = { href: "/sales", label: "Sales" };
  if (!isUuid(id)) return <Missing what="deposit" back={back} />;
  if (!can(company.role, "write")) return <NoAccess what="change deposits" back={{ href: view, label: "Back" }} />;
  const t = await getTransaction(db, company.id, id, today);
  if (!t || t.txn_type !== "deposit") return <Missing what="deposit" back={back} />;
  if (t.status === "voided") return <Missing what="deposit" title="This is void" back={{ href: view, label: "Back" }} body="A void deposit can't be changed. Record a new one instead." />;
  // filed from a bank line and split by category (interest, a refund): edited by category, not by payments
  if (t.lines.some((l) => l.line_kind === "category")) return <EditPurchase id={id} kind="money_in" />;

  const [pending, accounts, mine, flags] = await Promise.all([
    pendingDeposits(db, company.id, id),
    listAccounts(db, company.id),
    db.query<{ to_transaction_id: string }>(`select to_transaction_id from transaction_links where from_transaction_id = $1 and link_type = 'deposit_item'`, [id]).then((r) => r.rows.map((x) => x.to_transaction_id)),
    db.query<{ from_bank: boolean; reconciled: boolean }>(
      `select exists (select 1 from bank_feed_txns f where f.company_id = t.company_id
                       and (f.resolved_transaction_id = t.id or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = f.id and m.transaction_id = t.id))) as from_bank,
              exists (select 1 from cleared_items c where c.transaction_id = t.id and c.status = 'reconciled') as reconciled
         from transactions t where t.id = $1`,
      [id],
    ).then((r) => r.rows[0]),
  ]);
  const lockedReason = flags.reconciled ? "This deposit is reconciled. You can swap payments for ones of the same total and change the memo; the total, date and account stay as reconciled."
    : flags.from_bank ? "This matches a line on your bank statement, so its total and account follow the bank. You can swap payments for ones of the same total."
    : null;

  return (
    <DepositForm
      today={today}
      banks={accounts.filter((a) => a.account_type === "bank").map((a) => ({ id: a.id, name: a.name }))}
      pending={pending.map((p) => ({ id: p.id, kind: TYPE_LABEL[p.txn_type] ?? p.txn_type, number: p.doc_number, date: p.txn_date, customer: p.contact, method: p.method, cents: p.total_cents }))}
      initial={{ id: t.id, version: t.version, accountId: t.account_id ?? "", txnDate: t.txn_date, memo: t.private_note ?? "", itemIds: mine, lockedReason }}
    />
  );
}

export default function EditDepositPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded {...props} /></Suspense>;
}
