import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { listAccounts, listPaymentMethods } from "@/lib/services/lists";
import { getTransaction } from "@/lib/services/transactions";
import { Missing, NoAccess } from "@/components/app/missing";
import { BillPaymentForm, type EditableBill } from "./bill-payment-form";

export const metadata: Metadata = { title: "Edit bill payment" };

async function Loaded({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  const view = `/expenses/bill-payments/${id}`;
  const back = { href: "/expenses", label: "Expenses" };
  if (!isUuid(id)) return <Missing what="bill payment" back={back} />;
  if (!can(company.role, "write")) return <NoAccess what="change bill payments" back={{ href: view, label: "Back" }} />;
  const t = await getTransaction(db, company.id, id, today);
  if (!t || t.txn_type !== "bill_payment") return <Missing what="bill payment" back={back} />;
  if (t.status === "voided") return <Missing what="bill payment" title="This is void" back={{ href: view, label: "Back" }} body="A void payment can't be changed. Pay the bills again instead." />;

  const [accounts, methods, bills, flags] = await Promise.all([
    listAccounts(db, company.id),
    listPaymentMethods(db, company.id),
    // the vendor's bills as they'd stand without this payment: open ones, plus any it paid off
    db.query<EditableBill>(
      `select b.id, b.doc_number, b.txn_date::text as txn_date, b.due_date::text as due_date, b.total_cents,
              b.balance_cents + coalesce(l.amount_cents, 0) as open_cents, coalesce(l.amount_cents, 0) as paid_here
         from transactions b
         left join transaction_links l on l.to_transaction_id = b.id and l.from_transaction_id = $3 and l.link_type = 'payment_application'
        where b.company_id = $1 and b.contact_id = $2 and b.txn_type = 'bill' and b.voided_at is null and (b.balance_cents > 0 or l.id is not null)
        order by coalesce(b.due_date, b.txn_date), b.txn_date`,
      [company.id, t.contact.id, id],
    ).then((r) => r.rows.map((b) => ({ ...b, total_cents: Number(b.total_cents), open_cents: Number(b.open_cents), paid_here: Number(b.paid_here) }))),
    db.query<{ from_bank: boolean; reconciled: boolean; payment_method_id: string | null }>(
      `select exists (select 1 from bank_feed_txns f where f.company_id = t.company_id
                       and (f.resolved_transaction_id = t.id or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = f.id and m.transaction_id = t.id))) as from_bank,
              exists (select 1 from cleared_items c where c.transaction_id = t.id and c.status = 'reconciled') as reconciled,
              t.payment_method_id
         from transactions t where t.id = $1`,
      [id],
    ).then((r) => r.rows[0]),
  ]);
  const payFrom = accounts.filter((a) => (a.is_active && (a.account_type === "bank" || a.account_type === "credit_card")) || a.id === t.account_id);
  const lockedReason = flags.reconciled ? "This payment is reconciled, so its total, date and account stay as they were. You can move the amount between bills and change its notes."
    : flags.from_bank ? "This matches a line on your bank statement, so its total and account follow the bank. You can move the amount between bills."
    : null;

  return (
    <BillPaymentForm
      id={t.id}
      vendor={t.contact.display_name}
      bills={bills}
      payFrom={payFrom.map((a) => ({ id: a.id, name: a.name, isCard: a.account_type === "credit_card" }))}
      methods={methods.map((m) => ({ id: m.id, name: m.name }))}
      initial={{ version: t.version, accountId: t.account_id ?? "", txnDate: t.txn_date, methodId: flags.payment_method_id, checkNo: t.doc_number ?? "", memo: t.private_note ?? "", lockedReason }}
      today={today}
    />
  );
}

export default function EditBillPaymentPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded {...props} /></Suspense>;
}
