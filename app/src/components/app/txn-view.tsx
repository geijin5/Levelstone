import { Missing } from "./missing";
import { disputesToWriteOff } from "@/lib/payments/dispute-write-off";
import { formatMoney } from "@/components/ui/format";
import { WriteOffDispute } from "@/app/(app)/settings/payments/payments-controls";
import { TYPE_LABEL, txnHref } from "@/lib/util/txn-labels";
import Link from "next/link";
import { Download, Pencil, Repeat } from "lucide-react";
import { appContext } from "@/lib/context";
import { getTransaction } from "@/lib/services/transactions";
import { sendHistory } from "@/lib/services/documents";
import { Amount, Banner, Card, StatusPill, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, type Status } from "@/components/ui";
import { formatDate } from "@/components/ui";
import { PageBody, PageHeader } from "./page-header";
import { TxnActions } from "./txn-actions";
import { SendInvoice } from "./send-invoice";
import { SendReceipt } from "./send-receipt";
import { SendReminder } from "./reminder-controls";
import { ApplyCredits } from "./apply-credits";
import { ReconciledNotice } from "./reconciled-notice";
import { JobPicker } from "./job-picker";
import { LocationPicker } from "./location-picker";
import { LiveRefresh } from "./live-refresh";
import { Attachments } from "./attachments";
import { EstimateControls } from "./estimate-controls";
import { can } from "@/lib/auth/permissions";
import { taxLabel } from "@/lib/tax-label";

/** sales documents that reopen in their form to be changed */
const SALE_EDIT: Record<string, string> = { estimate: "estimates", invoice: "invoices", sales_receipt: "receipts", credit_memo: "credit-memos", payment: "payments", deposit: "deposits" };

export type ViewKind = "estimate" | "invoice" | "payment" | "sales_receipt" | "credit_memo" | "deposit" | "refund_receipt";
export { TYPE_LABEL, txnHref };
const NEW: Partial<Record<ViewKind, { href: string; label: string }>> = {
  invoice: { href: "/sales/invoices/new", label: "New invoice" },
  estimate: { href: "/sales/estimates/new", label: "New estimate" },
  payment: { href: "/sales/payments/new", label: "Receive payment" },
  sales_receipt: { href: "/sales/receipts/new", label: "New sales receipt" },
  credit_memo: { href: "/sales/credit-memos/new", label: "New credit memo" },
  deposit: { href: "/sales/deposits/new", label: "New deposit" },
};
const HAS_PDF = new Set(["invoice", "estimate", "sales_receipt", "credit_memo", "payment"]);

/** one place for what a saved sales document's status reads as */
export function docStatus(t: { txn_type: string; status: string; is_overdue: boolean; viewed?: boolean; expires_on?: string | null }, today?: string): { status: Status; label?: string; detail?: string } {
  if (t.status === "voided") return { status: "voided" };
  if (t.txn_type === "estimate") {
    if (t.status === "closed") return { status: "closed", label: "Converted" };
    if (t.status === "rejected") return { status: "rejected", label: "Declined" };
    if (t.status === "accepted") return { status: "accepted" };
    if (today && t.expires_on && t.expires_on < today) return { status: "overdue", label: "Expired" };
    return { status: "pending", label: t.viewed ? "Pending · viewed" : "Pending" };
  }
  if (t.txn_type === "invoice") {
    const detail = t.viewed ? "viewed" : undefined;
    if (t.is_overdue) return { status: "overdue", detail };
    if (t.status === "partial") return { status: "partial", detail };
    if ((t.status === "sent" || t.status === "open") && t.viewed) return { status: "viewed" };
    return { status: t.status as Status };
  }
  if (t.txn_type === "payment" || t.txn_type === "sales_receipt") return t.status === "deposited" ? { status: "deposited" } : { status: "open", label: "Not deposited" };
  if (t.txn_type === "refund_receipt") return { status: "closed", label: "Refunded" };
  if (t.txn_type === "credit_memo") return t.status === "closed" ? { status: "closed", label: "Fully applied" } : { status: "open", label: "Credit available" };
  return { status: t.status as Status };
}

/** what happened to the receipt emailed when a payment was saved (see savePayment) */
export type ReceiptOutcome = "sent" | "failed" | "no_email" | "already_sent" | null;

export async function TxnView({ id, expect, saved, receipt = null }: { id: string; expect: ViewKind; saved: boolean; receipt?: ReceiptOutcome }) {
  const { db, company, today } = await appContext();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <Missing what="transaction" back={{ href: "/sales", label: "Sales" }} />;
  const t = await getTransaction(db, company.id, id, today);
  if (!t || t.txn_type !== expect) return <Missing what="transaction" back={{ href: "/sales", label: "Sales" }} />;
  const st = docStatus({ ...t, viewed: !!t.viewed_at }, today);
  // a card dispute is recorded like a refund, but it's the customer's bank that took the money back
  const isDispute = t.txn_type === "refund_receipt" && t.stripe_source === "dispute";
  const isStatement = t.txn_type === "invoice" && t.doc_title === "statement";
  const title = `${isDispute ? "Card dispute" : isStatement ? "Statement" : TYPE_LABEL[t.txn_type]}${t.doc_number ? ` ${t.doc_number}` : ""}`;
  const voided = t.status === "voided";
  const canWrite = can(company.role, "write");
  const isInvoice = t.txn_type === "invoice";
  const isEstimate = t.txn_type === "estimate";
  const isDeposit = t.txn_type === "deposit";
  // refunds come from Stripe: they mirror money that has already gone back, so they aren't changed here
  const isRefund = t.txn_type === "refund_receipt";
  const owed = isInvoice && t.balance_cents > 0 && !voided;
  // a draft invoice: saved, but not in the books, not owed and not sendable until it's finished
  const draft = isInvoice && t.status === "draft";
  const isPayment = t.txn_type === "payment";
  const history = isInvoice || isPayment || isEstimate ? await sendHistory(db, company.id, t.id) : [];
  const lastReceipt = isPayment ? history.find((h) => h.status === "sent") : undefined;
  const lostDisputes = owed ? await disputesToWriteOff(db, company.id, t.id) : [];
  const isWriteOff = t.txn_type === "credit_memo" && t.stripe_source === "dispute_write_off";
  const refunds = t.links.filter((l) => l.direction === "in" && l.link_type === "refund_of");
  const ins = t.links.filter((l) => l.direction === "in" && l.link_type !== "refund_of");
  const outs = t.links.filter((l) => l.direction === "out");

  return (
    <>
      <PageHeader
        title={title}
        description={<>{isDeposit ? t.account : t.contact.display_name} · {formatDate(t.txn_date)}</>}
        actions={
          <>
            {canWrite && !isRefund && <TxnActions id={t.id} label={title} voided={voided} draft={draft} afterDelete="/sales" />}
            {HAS_PDF.has(t.txn_type) && (
              <a href={`/sales/pdf/${t.id}`} className={buttonStyles({ variant: "secondary" })} download>
                <Download aria-hidden className="size-4" />PDF
              </a>
            )}
            {isInvoice && (
              <a href={`/sales/pdf/${t.id}?as=${isStatement ? "invoice" : "statement"}`} className={buttonStyles({ variant: "secondary" })} download>
                <Download aria-hidden className="size-4" />{isStatement ? "As invoice" : "As statement"}
              </a>
            )}
            {canWrite && !voided && SALE_EDIT[t.txn_type] && !isWriteOff && !(isEstimate && t.status === "closed") && (
              <Link href={`/sales/${SALE_EDIT[t.txn_type]}/${t.id}/edit`} className={buttonStyles({ variant: draft ? "primary" : "secondary" })}><Pencil aria-hidden className="size-4" />{draft ? "Finish draft" : "Edit"}</Link>
            )}
            {(isInvoice || (isEstimate && t.status !== "closed")) && canWrite && !voided && !draft && (
              <SendInvoice
                id={t.id}
                noun={isEstimate ? "estimate" : isStatement ? "statement" : "invoice"}
                defaultTo={(t.bill_email?.length ? t.bill_email : t.contact.emails).join(", ")}
                subject={`${isEstimate ? "Estimate" : isStatement ? "Statement" : "Invoice"} ${t.doc_number ?? ""} from ${company.name}`.replace(/\s+/g, " ")}
                sentBefore={!!t.sent_at}
                primary={!t.sent_at && (owed || (isEstimate && t.status === "pending"))}
              />
            )}
            {isEstimate && canWrite && !voided && <EstimateControls id={t.id} status={t.status} label={title} total={formatMoney(t.total_cents)} />}
            {isPayment && canWrite && !voided && <SendReceipt id={t.id} sentBefore={!!lastReceipt} />}
            {owed && t.is_overdue && !draft && canWrite && <SendReminder id={t.id} />}
            {isInvoice && canWrite && !voided && !draft && <Link href={`/settings/recurring/new?from=${t.id}`} className={buttonStyles({ variant: "ghost" })}><Repeat aria-hidden className="size-4" />Make recurring</Link>}
            {owed && canWrite ? (
              <Link href={`/sales/payments/new?customer=${t.contact.id}&invoice=${t.id}`} className={buttonStyles({ variant: t.sent_at ? "primary" : "secondary" })}>Receive payment</Link>
            ) : t.txn_type === "credit_memo" && t.balance_cents > 0 && !voided && canWrite ? (
              <ApplyCredits customerId={t.contact.id} />
            ) : canWrite && NEW[expect] ? (
              <Link href={NEW[expect]!.href} className={buttonStyles({ variant: "secondary" })}>{NEW[expect]!.label}</Link>
            ) : null}
          </>
        }
      />
      <PageBody className="flex max-w-5xl flex-col gap-6">
        {(isInvoice || isEstimate) && t.sent_at && !t.viewed_at && !voided && <LiveRefresh />}
        {voided && <Banner tone="warning" title={`${title} is void`}>Its amounts are out of your books. It stays here for the record.</Banner>}
        {saved && isEstimate && <Banner tone="success" title={`${title} saved`}>An estimate isn’t in your books: nothing is owed until you convert it to an invoice. Nothing was sent to anyone.</Banner>}
        {isEstimate && t.customer_response && (
          <Banner tone={t.customer_response.answer === "accepted" ? "success" : "warning"} title={`${t.customer_response.name} ${t.customer_response.answer === "accepted" ? "accepted" : "declined"} this online`}>
            On {formatDate(t.customer_response.at.slice(0, 10))}, from the link in the email.{t.customer_response.answer === "accepted" && t.status === "accepted" ? " Convert it to an invoice when you’re ready to bill." : ""}
          </Banner>
        )}
        {saved && !draft && !isEstimate && <Banner tone="success" title={`${title} saved`}>
          It’s in your books, and reports include it. {receipt === "sent" ? "The customer was emailed a receipt." : receipt === "failed" || receipt === "no_email" ? "" : "Nothing was sent to anyone."}
        </Banner>}
        {saved && receipt === "failed" && <Banner tone="warning" title="The receipt email didn’t go out">The payment is saved. Choose Email receipt to try again.</Banner>}
        {saved && receipt === "no_email" && <Banner tone="warning" title="No receipt sent">This customer has no email address. Add one to the customer, then choose Email receipt.</Banner>}
        {draft && (
          <Banner tone={saved ? "success" : "info"} title={saved ? `Draft ${title.toLowerCase()} saved` : "This invoice is a draft"}>
            It isn’t in your books yet: no report or balance counts it, and it can’t be sent. Choose Finish draft when it’s ready.
          </Banner>
        )}
        {lostDisputes.map((d) => (
          <Banner key={d.disputeId} tone="warning" title="A card dispute on this invoice was lost"
            action={canWrite ? <WriteOffDispute disputeId={d.disputeId} invoiceLabel={title} amount={formatMoney(d.amountCents)} /> : undefined}>
            The customer’s bank kept {formatMoney(d.amountCents)} of their card payment, so it’s owed again. Ask the customer to pay it another way, or write it off as a bad debt.
          </Banner>
        ))}
        {isWriteOff && !voided && <Banner tone="info" title="Written off after a lost card dispute">This credit memo records the amount as a bad debt. To undo it, void it: the invoice opens again.</Banner>}
        {isDispute && <Banner tone="warning" title="Taken back by a card dispute">The customer disputed this card payment with their bank, and Stripe took the money back while the bank decides. Respond in your Stripe dashboard. If you win, the money comes back and is recorded as a payment on the invoice. This can’t be changed or voided here.</Banner>}
        {isRefund && !isDispute && <Banner tone="info" title="Refunded through Stripe">This records money that went back to the customer from your Stripe account, so it can’t be changed or voided here. Refunds are made in your Stripe dashboard.</Banner>}
        {refunds.length > 0 && <Banner tone="info" title="Part of this payment was taken back">A refund or card dispute is recorded against it below, so this payment can’t be changed or voided.</Banner>}
        <ReconciledNotice db={db} companyId={company.id} id={t.id} voided={voided} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Card title="Status">
            <StatusPill status={st.status} label={st.label} detail={[t.is_overdue && t.due_date && `due ${formatDate(t.due_date)}`, st.detail].filter(Boolean).join(" · ") || undefined} />
            {(isInvoice || isEstimate) && (t.sent_at || t.viewed_at) && (
              <p className="mt-2 text-xs text-muted">
                {t.sent_at && <>Sent {formatDate(t.sent_at)}</>}
                {t.viewed_at && <>{t.sent_at ? " · " : ""}Opened by the customer {formatDate(t.viewed_at)} at {t.viewed_time}</>}
              </p>
            )}
            {isPayment && lastReceipt?.sent_at && <p className="mt-2 text-xs text-muted">Receipt emailed {formatDate(lastReceipt.sent_at)} to {lastReceipt.to_emails.join(", ")}</p>}
          </Card>
          {isEstimate ? (
            <Card title="Expires">{t.expires_on ? <p className="num text-xl font-bold">{formatDate(t.expires_on)}</p> : <p className="text-sm text-muted">No expiry date</p>}</Card>
          ) : (
          <Card title={isInvoice ? "Balance due" : t.txn_type === "credit_memo" ? "Credit left" : isDeposit || isRefund || t.txn_type === "sales_receipt" ? "Amount" : "Unapplied"}>
            {draft
              ? <p className="text-sm text-muted">Nothing until it’s finished</p>
              : <Amount cents={isDeposit || isRefund || t.txn_type === "sales_receipt" ? t.total_cents : t.balance_cents} className="text-xl font-bold" />}
          </Card>
          )}
          <Card title="Total"><Amount cents={t.total_cents} className="text-xl font-bold" /></Card>
        </div>
        <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          {isDeposit && t.contact.id && <><dt className="text-muted">Received from</dt><dd className="wrap-anywhere">{t.contact.display_name}</dd></>}
          {!isDeposit && <><dt className="text-muted">Customer</dt><dd className="wrap-anywhere"><Link href={`/sales/customers/${t.contact.id}`} className="text-accent underline-offset-2 hover:underline">{t.contact.display_name}</Link></dd></>}
          <dt className="text-muted">Date</dt><dd className="num">{formatDate(t.txn_date)}</dd>
          {t.due_date && <><dt className="text-muted">Due</dt><dd className="num">{formatDate(t.due_date)}{t.terms ? ` (${t.terms})` : ""}</dd></>}
          {(t.txn_type === "payment" || t.txn_type === "sales_receipt" || isDeposit) && t.account && <><dt className="text-muted">Deposited to</dt><dd>{t.account}</dd></>}
          {isRefund && t.account && <><dt className="text-muted">Refunded from</dt><dd>{t.account}</dd></>}
          {t.payment_method && <><dt className="text-muted">Payment method</dt><dd>{t.payment_method}</dd></>}
          {t.ref_no && <><dt className="text-muted">Reference no.</dt><dd>{t.ref_no}</dd></>}
        </dl>

        {t.lines.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <THead><tr><Th>#</Th><Th>{isDeposit ? "Category" : "Product or service"}</Th><Th>Description</Th><Th numeric>Qty</Th><Th numeric>Rate</Th><Th numeric>Amount</Th></tr></THead>
              <TBody>
                {t.lines.map((l) => (
                  <Tr key={l.line_no}>
                    <Td className="num text-muted">{l.line_no}</Td><Td>{l.line_kind === "category" ? l.account : l.item}</Td><Td className="max-w-md wrap-anywhere text-muted">{l.description}</Td>
                    <Td numeric>{l.qty ? Number(l.qty).toString() : ""}</Td>
                    <Td numeric>{l.rate_cents ? <Amount cents={Number(l.rate_cents)} /> : ""}</Td>
                    <Td numeric><Amount cents={l.amount_cents} /></Td>
                  </Tr>
                ))}
              </TBody>
              <TFoot>
                {(t.discount_cents > 0 || t.shipping_cents > 0 || t.tax_cents !== 0) && <tr><Td colSpan={5}>Subtotal</Td><Td numeric><Amount cents={t.subtotal_cents} /></Td></tr>}
                {t.discount_cents > 0 && <tr><Td colSpan={5}>{t.discount_percent ? `Discount (${Number(t.discount_percent)}%)` : "Discount"}</Td><Td numeric><Amount cents={-t.discount_cents} /></Td></tr>}
                {t.shipping_cents > 0 && <tr><Td colSpan={5}>Shipping</Td><Td numeric><Amount cents={t.shipping_cents} /></Td></tr>}
                {t.tax_cents !== 0 && <tr><Td colSpan={5}>{taxLabel(t)}</Td><Td numeric><Amount cents={t.tax_cents} /></Td></tr>}
                <tr><Td colSpan={5}>Total</Td><Td numeric><Amount cents={t.total_cents} /></Td></tr>
              </TFoot>
            </Table>
          </div>
        )}

        {isInvoice && <LinkList title="Payments and credits" empty="Nothing paid or credited yet." links={ins} />}
        {isInvoice && outs.some((l) => l.link_type === "estimate_to_invoice") && <LinkList title="Made from" empty="" links={outs.filter((l) => l.link_type === "estimate_to_invoice")} />}
        {isEstimate && ins.length > 0 && <LinkList title="Invoice" empty="" links={ins} />}
        {isDeposit && (outs.length > 0 || t.lines.length === 0) && <LinkList title="In this deposit" empty="Nothing in this deposit." links={outs} />}
        {(t.txn_type === "payment" || t.txn_type === "credit_memo") && (
          <LinkList title="Applied to" empty="Not applied to any invoice yet. It stays as a credit for this customer." links={outs} />
        )}
        {(t.txn_type === "payment" || t.txn_type === "sales_receipt") && ins.length > 0 && <LinkList title="Deposited in" empty="" links={ins} />}
        {refunds.length > 0 && <LinkList title="Refunds and disputes" empty="" links={refunds} />}
        {isRefund && <LinkList title={isDispute ? "Disputed payment" : "Refund of"} empty="" links={outs} />}

        {(isInvoice || isEstimate) && history.length > 0 && (
          <section aria-labelledby="sent">
            <h2 id="sent" className="mb-2 text-sm font-semibold">Emails</h2>
            <ul className="divide-y divide-border rounded-lg border border-border text-sm">
              {history.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span className="min-w-0 wrap-anywhere">{h.to_emails.join(", ")}</span>
                  <span className="text-muted">{h.status === "failed" ? "Didn't send" : `Sent ${formatDate(h.sent_at ?? h.created_at)}`}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(t.customer_memo || t.private_note) && (
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            {t.customer_memo && <div><dt className="text-xs text-muted">Message to the customer</dt><dd className="whitespace-pre-wrap wrap-anywhere">{t.customer_memo}</dd></div>}
            {t.private_note && <div><dt className="text-xs text-muted">{isDeposit ? "Memo" : "Internal note"}</dt><dd className="whitespace-pre-wrap wrap-anywhere">{t.private_note}</dd></div>}
          </dl>
        )}

        {!voided && !isEstimate && <LocationPicker transactionId={t.id} canWrite={canWrite} />}
        {!voided && <JobPicker transactionId={t.id} canWrite={canWrite} />}
        <Attachments transactionId={t.id} canWrite={canWrite && !voided} />
      </PageBody>
    </>
  );
}

export function LinkList({ title, empty, links }: { title: string; empty: string; links: { id: string; txn_type: string; doc_number: string | null; txn_date: string; amount_cents: number }[] }) {
  const hid = `l-${title.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <section aria-labelledby={hid}>
      <h2 id={hid} className="mb-2 text-sm font-semibold">{title}</h2>
      {links.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {links.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
              <Link href={txnHref(l.txn_type, l.id)} className="text-accent hover:underline">
                {TYPE_LABEL[l.txn_type]}{l.doc_number ? ` ${l.doc_number}` : ""} · <span className="num">{formatDate(l.txn_date)}</span>
              </Link>
              <Amount cents={l.amount_cents} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
