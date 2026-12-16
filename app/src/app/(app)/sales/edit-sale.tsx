import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { getTransaction } from "@/lib/services/transactions";
import { Missing, NoAccess } from "@/components/app/missing";
import { salesFormData } from "./form-data";
import { InvoiceForm } from "./invoices/new/invoice-form";

type Kind = "receipt" | "credit";
const TYPE: Record<Kind, string> = { receipt: "sales_receipt", credit: "credit_memo" };
const PATH: Record<Kind, string> = { receipt: "receipts", credit: "credit-memos" };
const NOUN: Record<Kind, string> = { receipt: "sales receipt", credit: "credit memo" };

/** S25 and S26 in edit mode: the saved document back in its own form */
export async function EditSale({ id, kind }: { id: string; kind: Kind }) {
  const { db, company, today } = await appContext();
  const view = `/sales/${PATH[kind]}/${id}`;
  const back = { href: "/sales", label: "Sales" };
  if (!isUuid(id)) return <Missing what={NOUN[kind]} back={back} />;
  if (!can(company.role, "write")) return <NoAccess what={`change ${NOUN[kind]}s`} back={{ href: view, label: "Back" }} />;
  const t = await getTransaction(db, company.id, id, today);
  if (!t || t.txn_type !== TYPE[kind]) return <Missing what={NOUN[kind]} back={back} />;
  if (t.status === "voided") return <Missing what={NOUN[kind]} title="This is void" back={{ href: view, label: "Back" }} body="A void transaction can't be changed. Enter a new one instead." />;

  const f = (await db.query<{ used: string; deposited: boolean; from_bank: boolean; reconciled: boolean; payment_method_id: string | null }>(
    `select coalesce((select sum(amount_cents) from transaction_links l where l.from_transaction_id = t.id and l.link_type = 'credit_application'), 0)::bigint as used,
            exists (select 1 from transaction_links l join transactions d on d.id = l.from_transaction_id
                     where l.to_transaction_id = t.id and l.link_type = 'deposit_item' and d.voided_at is null) as deposited,
            exists (select 1 from bank_feed_txns b where b.company_id = t.company_id
                     and (b.resolved_transaction_id = t.id or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = b.id and m.transaction_id = t.id))) as from_bank,
            exists (select 1 from cleared_items c where c.transaction_id = t.id and c.status = 'reconciled') as reconciled,
            t.payment_method_id
       from transactions t where t.id = $1`,
    [id],
  )).rows[0];

  const data = await salesFormData(db, company.id, today);
  if (!data.customers.some((c) => c.value === t.contact.id)) data.customers.push({ value: t.contact.id, label: t.contact.display_name });
  const lockedReason = kind !== "receipt" ? null
    : f.reconciled ? "This receipt is reconciled. You can change its products and notes, but the total, date and deposit account stay as reconciled."
    : f.deposited ? "This money is in a bank deposit. You can change its products and notes, but the total and where it went stay the same."
    : f.from_bank ? "This came from a line on your bank statement. Its total and account follow the bank."
    : null;

  return (
    <InvoiceForm
      kind={kind}
      data={data}
      presetCustomerId={null}
      savedNotice={null}
      initial={{
        id: t.id,
        version: t.version,
        customerId: t.contact.id,
        termsId: null,
        txnDate: t.txn_date,
        dueDate: null,
        docNumber: t.doc_number ?? "",
        memo: t.customer_memo ?? "",
        note: t.private_note ?? "",
        lines: t.lines.map((l) => ({ itemId: l.item_id, description: l.description ?? "", qty: l.qty ? String(Number(l.qty)) : "1", rateCents: l.rate_cents, taxable: l.taxable })),
        appliedCents: kind === "credit" ? Number(f.used) : 0,
        depositToId: kind === "receipt" ? t.account_id : null,
        methodId: f.payment_method_id,
        refNo: t.ref_no ?? "",
        lockedReason,
        discountPercent: t.discount_percent,
        discountCents: t.discount_cents,
        shippingCents: t.shipping_cents,
        taxCodeId: t.tax_code_id,
      }}
    />
  );
}
