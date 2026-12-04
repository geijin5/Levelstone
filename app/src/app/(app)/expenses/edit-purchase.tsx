import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { getTransaction } from "@/lib/services/transactions";
import { Missing, NoAccess } from "@/components/app/missing";
import { purchaseFormData } from "./form-data";
import { PurchaseForm, type PurchaseKind } from "./purchase-form";

const TYPES: Record<PurchaseKind, string[]> = { bill: ["bill"], expense: ["expense", "check", "cc_charge"], credit: ["vendor_credit"], money_in: ["cc_credit", "deposit"] };
const PATH: Record<PurchaseKind, string> = { bill: "bills", expense: "expenses", credit: "vendor-credits", money_in: "expenses" };
const NOUN: Record<PurchaseKind, string> = { bill: "bill", expense: "expense", credit: "vendor credit", money_in: "transaction" };
const INCOME_FIRST = ["Income", "Other income"];

/** S30, S32, S33 in edit mode: the saved document in the same form it was entered in */
export async function EditPurchase({ id, kind: asked }: { id: string; kind: PurchaseKind }) {
  const { db, company, today } = await appContext();
  let kind = asked;
  let view = `/expenses/${PATH[kind]}/${id}`;
  const back = { href: "/expenses", label: "Expenses" };
  if (!isUuid(id)) return <Missing what={NOUN[kind]} back={back} />;
  if (!can(company.role, "write")) return <NoAccess what={`change ${NOUN[kind]}s`} back={{ href: view, label: "Back" }} />;
  const t = await getTransaction(db, company.id, id, today);
  // a card credit lives with expenses but is money in, split by category
  if (t?.txn_type === "cc_credit" && kind === "expense") kind = "money_in";
  if (t?.txn_type === "deposit") view = `/sales/deposits/${id}`;
  if (!t || !TYPES[kind].includes(t.txn_type)) return <Missing what={NOUN[kind]} back={back} />;
  if (t.status === "voided") return <Missing what={NOUN[kind]} title="This is void" back={{ href: view, label: "Back" }} body="A void transaction can't be changed. Enter a new one instead." />;

  const flags = (await db.query<{ used: string; from_bank: boolean; reconciled: boolean; payment_method_id: string | null }>(
    `select (case when t.txn_type = 'vendor_credit'
               then coalesce((select sum(amount_cents) from transaction_links l where l.from_transaction_id = t.id and l.link_type = 'credit_application'), 0)
               else coalesce((select sum(amount_cents) from transaction_links l where l.to_transaction_id = t.id and l.link_type in ('payment_application','credit_application')), 0) end)::bigint as used,
            exists (select 1 from bank_feed_txns f where f.company_id = t.company_id
                     and (f.resolved_transaction_id = t.id or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = f.id and m.transaction_id = t.id))) as from_bank,
            exists (select 1 from cleared_items c where c.transaction_id = t.id and c.status = 'reconciled') as reconciled,
            t.payment_method_id
       from transactions t where t.id = $1`,
    [id],
  )).rows[0];

  const data = await purchaseFormData(db, company.id, today);
  // money in is mostly income or a refund back to an expense: income first
  if (kind === "money_in") data.categories = [...data.categories.filter((c) => INCOME_FIRST.includes(c.hint ?? "")), ...data.categories.filter((c) => !INCOME_FIRST.includes(c.hint ?? ""))];
  // a vendor or payee made inactive since stays choosable on their own document
  const list = kind === "expense" || kind === "money_in" ? data.payees : data.vendors;
  if (t.contact.id && !list.some((v) => v.value === t.contact.id)) list.push({ value: t.contact.id, label: t.contact.display_name });

  return (
    <PurchaseForm
      kind={kind}
      data={data}
      presetVendorId={null}
      savedNotice={null}
      initial={{
        id: t.id,
        version: t.version,
        vendorId: t.contact.id || null,
        termsId: t.terms_id,
        txnDate: t.txn_date,
        dueDate: t.due_date,
        docNumber: t.doc_number ?? "",
        payFromId: kind === "expense" || kind === "money_in" ? t.account_id : null,
        asCheck: t.txn_type === "check",
        methodId: flags.payment_method_id,
        note: t.private_note ?? "",
        cats: t.lines.filter((l) => l.line_kind === "category").map((l) => ({ accountId: l.account_id!, description: l.description ?? "", amountCents: l.amount_cents })),
        items: t.lines.filter((l) => l.line_kind === "item").map((l) => ({ itemId: l.item_id!, description: l.description ?? "", qty: l.qty ? String(Number(l.qty)) : "1", rateCents: l.rate_cents })),
        usedCents: Number(flags.used),
        fromBank: flags.from_bank,
        reconciled: flags.reconciled,
        ...(kind === "money_in" ? { title: t.txn_type === "cc_credit" ? "Card credit" : "Bank deposit", viewHref: view } : {}),
      }}
    />
  );
}
