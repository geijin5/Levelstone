import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { listAccounts, listContacts, listPaymentMethods } from "@/lib/services/lists";
import { getTransaction, type OpenInvoice } from "@/lib/services/transactions";
import { Missing, NoAccess } from "@/components/app/missing";
import { formatMoney } from "@/components/ui";
import { PaymentForm } from "../../new/payment-form";

export const metadata: Metadata = { title: "Edit payment" };

/** S23 in edit mode */
async function Loaded({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  const view = `/sales/payments/${id}`;
  const back = { href: "/sales", label: "Sales" };
  if (!isUuid(id)) return <Missing what="payment" back={back} />;
  if (!can(company.role, "write")) return <NoAccess what="change payments" back={{ href: view, label: "Back" }} />;
  const t = await getTransaction(db, company.id, id, today);
  if (!t || t.txn_type !== "payment") return <Missing what="payment" back={back} />;
  if (t.status === "voided") return <Missing what="payment" title="This is void" back={{ href: view, label: "Back" }} body="A void payment can't be changed. Record a new one instead." />;

  const [customers, methods, accounts, flags, invoices] = await Promise.all([
    listContacts(db, company.id, { kind: "customer", today }),
    listPaymentMethods(db, company.id),
    listAccounts(db, company.id),
    db.query<{ deposited: boolean; from_bank: boolean; reconciled: boolean; clearing: boolean; payment_method_id: string | null }>(
      `select exists (select 1 from transaction_links l join transactions d on d.id = l.from_transaction_id
                       where l.to_transaction_id = t.id and l.link_type = 'deposit_item' and d.voided_at is null) as deposited,
              exists (select 1 from bank_feed_txns f where f.company_id = t.company_id
                       and (f.resolved_transaction_id = t.id or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = f.id and m.transaction_id = t.id))) as from_bank,
              exists (select 1 from cleared_items c where c.transaction_id = t.id and c.status = 'reconciled') as reconciled,
              coalesce((select a.system_role = 'stripe_clearing' from accounts a where a.id = t.account_id), false) as clearing,
              t.payment_method_id
         from transactions t where t.id = $1`,
      [id],
    ).then((r) => r.rows[0]),
    // the customer's invoices as they'd stand without this payment: open ones, plus any this payment closed
    db.query<OpenInvoice & { mine: string }>(
      `select i.id, i.doc_number, i.txn_date::text as txn_date, i.due_date::text as due_date, i.total_cents,
              i.balance_cents + coalesce(l.amount_cents, 0) as balance_cents, coalesce(l.amount_cents, 0) as mine
         from transactions i
         left join transaction_links l on l.to_transaction_id = i.id and l.from_transaction_id = $3 and l.link_type = 'payment_application'
        where i.company_id = $1 and i.contact_id = $2 and i.txn_type = 'invoice' and i.voided_at is null and (i.balance_cents > 0 or l.id is not null)
        order by coalesce(i.due_date, i.txn_date), i.txn_date`,
      [company.id, t.contact.id, id],
    ).then((r) => r.rows),
  ]);
  const deposit = accounts.filter((a) => a.account_type === "bank" || a.system_role === "undeposited_funds" || a.id === t.account_id);
  const options = customers.map((c) => ({ value: c.id, label: c.display_name, hint: c.open_cents ? `owes ${formatMoney(c.open_cents)}` : undefined }));
  if (!options.some((c) => c.value === t.contact.id)) options.push({ value: t.contact.id, label: t.contact.display_name, hint: undefined });
  const lockedReason = flags.reconciled ? "This payment is reconciled. You can change the invoices it pays and its notes; the amount, date and account stay as reconciled."
    : flags.deposited ? "This payment is in a bank deposit. You can change the invoices it pays and its notes; to change the amount or account, take it out of the deposit first."
    : flags.from_bank ? "This came from a line on your bank statement, so its amount and account follow the bank."
    : flags.clearing ? "This came in as a card payment, so its amount and account follow the card processor."
    : null;

  return (
    <PaymentForm
      customers={options}
      methods={methods}
      depositAccounts={deposit.map((a) => ({ id: a.id, name: a.name }))}
      defaultDepositId={t.account_id ?? ""}
      today={today}
      presetCustomerId={null}
      presetInvoiceId={null}
      presetOpen={[]}
      initial={{
        id: t.id,
        version: t.version,
        customerId: t.contact.id,
        txnDate: t.txn_date,
        methodId: flags.payment_method_id,
        refNo: t.doc_number ?? "",
        depositId: t.account_id ?? "",
        memo: t.private_note ?? "",
        amountCents: t.total_cents,
        applied: Object.fromEntries(invoices.filter((i) => Number(i.mine) > 0).map((i) => [i.id, Number(i.mine)])),
        open: invoices.map((i) => ({ id: i.id, doc_number: i.doc_number, txn_date: i.txn_date, due_date: i.due_date, total_cents: Number(i.total_cents), balance_cents: Number(i.balance_cents) })),
        lockedReason,
      }}
    />
  );
}

export default function EditPaymentPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded {...props} /></Suspense>;
}
