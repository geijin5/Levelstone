import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getTransaction } from "@/lib/services/transactions";
import { Amount, Banner, Card, StatusPill, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, formatDate, type Status } from "@/components/ui";
import { Missing } from "./missing";
import { PageBody, PageHeader } from "./page-header";
import { TxnActions } from "./txn-actions";
import { LinkList, TYPE_LABEL } from "./txn-view";
import { ApplyVendorCredit } from "./apply-vendor-credit";
import { JobPicker } from "./job-picker";
import { LocationPicker } from "./location-picker";
import { Attachments } from "./attachments";
import { ReconciledNotice } from "./reconciled-notice";

/** documents that open in their form to be changed (a card credit opens the expense route, which edits it as money in) */
const EDIT: Record<string, string> = { bill: "bills", expense: "expenses", check: "expenses", cc_charge: "expenses", cc_credit: "expenses", vendor_credit: "vendor-credits", bill_payment: "bill-payments" };

export type PurchaseViewKind = "bill" | "bill_payment" | "expense" | "vendor_credit";
const ACCEPTS: Record<PurchaseViewKind, string[]> = {
  bill: ["bill"], bill_payment: ["bill_payment"], expense: ["expense", "check", "cc_charge", "cc_credit"], vendor_credit: ["vendor_credit"],
};
const NEW: Record<PurchaseViewKind, { href: string; label: string }> = {
  bill: { href: "/expenses/bills/new", label: "New bill" },
  bill_payment: { href: "/expenses/pay-bills", label: "Pay bills" },
  expense: { href: "/expenses/expenses/new", label: "New expense" },
  vendor_credit: { href: "/expenses/vendor-credits/new", label: "New vendor credit" },
};

/** what a saved money-out document's status reads as */
export function purchaseStatus(t: { txn_type: string; status: string; is_overdue?: boolean; balance_cents: number; total_cents: number }): { status: Status; label?: string } {
  if (t.status === "voided") return { status: "voided" };
  if (t.txn_type === "bill") {
    if (t.balance_cents === 0) return { status: "paid" };
    if (t.is_overdue) return { status: "overdue" };
    if (t.balance_cents < t.total_cents) return { status: "partial" };
    return { status: "open", label: "Open" };
  }
  if (t.txn_type === "vendor_credit") return t.balance_cents === 0 ? { status: "closed", label: "Fully applied" } : { status: "open", label: "Credit available" };
  return { status: "paid" };
}

/** S30 / S31 / S32 / S33 after saving: one bill, payment, expense or vendor credit */
export async function PurchaseView({ id, expect, saved }: { id: string; expect: PurchaseViewKind; saved: boolean }) {
  const { db, company, today } = await appContext();
  const back = { href: "/expenses", label: "Expenses" };
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <Missing what="transaction" back={back} />;
  const t = await getTransaction(db, company.id, id, today);
  if (!t || !ACCEPTS[expect].includes(t.txn_type)) return <Missing what="transaction" back={back} />;
  const overdue = t.txn_type === "bill" && t.balance_cents > 0 && t.status !== "voided" && !!t.due_date && t.due_date < today;
  const st = purchaseStatus({ ...t, is_overdue: overdue });
  const title = `${TYPE_LABEL[t.txn_type]}${t.doc_number ? ` ${t.doc_number}` : ""}`;
  const voided = t.status === "voided";
  const canWrite = can(company.role, "write");
  const isBill = t.txn_type === "bill";
  const isCredit = t.txn_type === "vendor_credit";
  const isPayment = t.txn_type === "bill_payment";
  const isSpend = ["expense", "check", "cc_charge", "cc_credit"].includes(t.txn_type);
  const ins = t.links.filter((l) => l.direction === "in");
  const outs = t.links.filter((l) => l.direction === "out");
  const who = t.contact.display_name;
  const hasVendor = !!t.contact.id;
  let openBills = 0;
  if (isCredit && t.balance_cents > 0 && hasVendor) {
    openBills = Number((await db.query<{ n: number }>(`select count(*)::int n from transactions where company_id = $1 and contact_id = $2 and txn_type = 'bill' and voided_at is null and balance_cents > 0`, [company.id, t.contact.id])).rows[0].n);
  }

  return (
    <>
      <PageHeader
        title={title}
        description={<>{who || "No payee"} · {formatDate(t.txn_date)}</>}
        actions={
          <>
            {canWrite && <TxnActions id={t.id} label={title} voided={voided} afterDelete="/expenses" />}
            {canWrite && !voided && ["expense", "check", "cc_charge", "bill"].includes(t.txn_type) && <Link href={`/settings/recurring/new?from=${t.id}`} className={buttonStyles({ variant: "ghost" })}>Make recurring</Link>}
            {canWrite && !voided && EDIT[t.txn_type] && <Link href={`/expenses/${EDIT[t.txn_type]}/${t.id}/edit`} className={buttonStyles({ variant: "secondary" })}>Edit</Link>}
            {isBill && t.balance_cents > 0 && !voided && canWrite ? (
              <Link href={`/expenses/pay-bills?vendor=${t.contact.id}`} className={buttonStyles()}>Pay this bill</Link>
            ) : isCredit && openBills > 0 && !voided && canWrite ? (
              <ApplyVendorCredit vendorId={t.contact.id} />
            ) : canWrite ? (
              <Link href={NEW[expect].href} className={buttonStyles({ variant: "secondary" })}>{NEW[expect].label}</Link>
            ) : null}
          </>
        }
      />
      <PageBody className="flex max-w-5xl flex-col gap-6">
        {voided && <Banner tone="warning" title={`${title} is void`}>Its amounts are out of your books. It stays here for the record.</Banner>}
        {saved && <Banner tone="success" title={`${title} saved`}>It’s in your books now. Reports already include it.</Banner>}
        <ReconciledNotice db={db} companyId={company.id} id={t.id} voided={voided} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Card title="Status">
            <StatusPill status={st.status} label={st.label} detail={overdue && t.due_date ? `due ${formatDate(t.due_date)}` : undefined} />
          </Card>
          <Card title={isBill ? "Still to pay" : isCredit ? "Credit left" : "Amount"}>
            <Amount cents={isBill || isCredit ? t.balance_cents : t.total_cents} className="text-xl font-bold" />
          </Card>
          <Card title="Total"><Amount cents={t.total_cents} className="text-xl font-bold" /></Card>
        </div>

        <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted">{isSpend ? "Payee" : "Vendor"}</dt>
          <dd className="wrap-anywhere">{hasVendor ? <Link href={`/expenses/vendors/${t.contact.id}`} className="text-accent underline-offset-2 hover:underline">{who}</Link> : "Not recorded"}</dd>
          <dt className="text-muted">Date</dt><dd className="num">{formatDate(t.txn_date)}</dd>
          {t.due_date && <><dt className="text-muted">Due</dt><dd className="num">{formatDate(t.due_date)}{t.terms ? ` (${t.terms})` : ""}</dd></>}
          {(isSpend || isPayment) && t.account && <><dt className="text-muted">{t.txn_type === "cc_credit" ? "Credited to" : "Paid from"}</dt><dd>{t.account}</dd></>}
          {t.payment_method && <><dt className="text-muted">Payment method</dt><dd>{t.payment_method}</dd></>}
        </dl>

        {t.lines.length > 0 && (
          <div className="rounded-lg border border-border">
            <Table>
              <caption className="sr-only">Lines</caption>
              <THead><tr><Th className="hidden sm:table-cell">#</Th><Th>Category or product</Th><Th className="hidden md:table-cell">Description</Th><Th numeric className="hidden sm:table-cell">Qty</Th><Th numeric className="hidden sm:table-cell">Cost</Th><Th numeric>Amount</Th></tr></THead>
              <TBody>
                {t.lines.map((l) => (
                  <Tr key={l.line_no}>
                    <Td className="num hidden text-muted sm:table-cell">{l.line_no}</Td>
                    <Td className="wrap-anywhere">
                      {l.line_kind === "item" ? l.item : l.account}
                      {l.line_kind === "item" && <span className="block text-xs text-muted">{l.account}</span>}
                      {l.description && <span className="block text-xs text-muted md:hidden">{l.description}</span>}
                    </Td>
                    <Td className="hidden max-w-md text-muted wrap-anywhere md:table-cell">{l.description}</Td>
                    <Td numeric className="hidden sm:table-cell">{l.qty ? Number(l.qty).toString() : ""}</Td>
                    <Td numeric className="hidden sm:table-cell">{l.rate_cents ? <Amount cents={Number(l.rate_cents)} /> : ""}</Td>
                    <Td numeric><Amount cents={l.amount_cents} /></Td>
                  </Tr>
                ))}
              </TBody>
              <TFoot><tr><Td className="sm:hidden">Total</Td><Td colSpan={5} className="hidden sm:table-cell">Total</Td><Td numeric><Amount cents={t.total_cents} /></Td></tr></TFoot>
            </Table>
          </div>
        )}

        {isBill && <LinkList title="Payments and credits" empty="Nothing paid or credited yet." links={ins} />}
        {isPayment && <LinkList title="Bills paid" empty="Not applied to any bill." links={outs} />}
        {isCredit && <LinkList title="Applied to" empty="Not used yet. It comes off the next bill you pay this vendor." links={outs} />}

        {t.private_note && (
          <dl className="text-sm"><dt className="text-xs text-muted">Memo</dt><dd className="whitespace-pre-wrap wrap-anywhere">{t.private_note}</dd></dl>
        )}

        {!voided && t.txn_type !== "purchase_order" && <LocationPicker transactionId={t.id} canWrite={canWrite} />}
        {!voided && t.txn_type !== "bill_payment" && <JobPicker transactionId={t.id} canWrite={canWrite} />}
        <Attachments transactionId={t.id} canWrite={canWrite && !voided} dropLabel="Drop a receipt or bill here, or browse" />
      </PageBody>
    </>
  );
}
