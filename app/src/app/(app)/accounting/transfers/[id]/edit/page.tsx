import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { listAccounts } from "@/lib/services/lists";
import { editLocks, TRANSFER_TYPES } from "@/lib/services/accounting";
import { getTransaction } from "@/lib/services/transactions";
import { Missing, NoAccess } from "@/components/app/missing";
import { TransferForm } from "../../new/transfer-form";

export const metadata: Metadata = { title: "Edit transfer" };

/** S36 in edit mode */
async function Loaded({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  const view = `/accounting/transfers/${id}`;
  const back = { href: "/accounting/accounts", label: "Chart of accounts" };
  if (!isUuid(id)) return <Missing what="transfer" back={back} />;
  if (!can(company.role, "write")) return <NoAccess what="change transfers" back={{ href: view, label: "Back" }} />;
  const t = await getTransaction(db, company.id, id, today);
  if (!t || t.txn_type !== "transfer") return <Missing what="transfer" back={back} />;
  if (t.status === "voided") return <Missing what="transfer" title="This is void" back={{ href: view, label: "Back" }} body="A void transfer can't be changed. Enter a new one instead." />;

  const [accounts, locks, ids] = await Promise.all([
    listAccounts(db, company.id),
    editLocks(db, company.id, id),
    db.query<{ account_id: string; to_account_id: string }>(`select account_id, to_account_id from transactions where id = $1`, [id]).then((r) => r.rows[0]),
  ]);
  const fixedIds = locks.map((l) => l.account_id);
  const reconciled = locks.some((l) => l.why === "reconciled");
  const lockedReason = !locks.length ? null
    : reconciled ? `This transfer is reconciled on ${locks.filter((l) => l.why === "reconciled").map((l) => l.account).join(" and ")}, so its amount, accounts and date stay as they were. You can change the memo, or undo the reconciliation first.`
    : `This transfer came from a line on your ${locks.map((l) => l.account).join(" and ")} statement, so its amount and that side stay as they were. You can change the date, the memo and the other account.`;

  return (
    <TransferForm
      accounts={accounts.filter((a) => (a.is_active && TRANSFER_TYPES.has(a.account_type)) || a.id === ids.account_id || a.id === ids.to_account_id).map((a) => ({ id: a.id, name: a.name, balance_cents: a.balance_cents }))}
      today={today}
      initial={{
        id: t.id, version: t.version, fromId: ids.account_id, toId: ids.to_account_id, amountCents: t.total_cents, txnDate: t.txn_date, memo: t.private_note ?? "",
        lockedReason,
        // reconciled: the database keeps both accounts, the amount and the date
        fixedAccountIds: reconciled ? [ids.account_id, ids.to_account_id] : fixedIds,
        dateLocked: reconciled,
      }}
    />
  );
}

export default function EditTransferPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded {...props} /></Suspense>;
}
