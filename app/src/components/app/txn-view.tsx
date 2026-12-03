import { Missing } from "./missing";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { getTransaction } from "@/lib/services/transactions";
import { Amount, Banner, Card, StatusPill, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, type Status } from "@/components/ui";
import { formatDate } from "@/components/ui";
import { PageBody, PageHeader } from "./page-header";
import { TxnActions } from "./txn-actions";
import { can } from "@/lib/auth/permissions";

const TYPE_LABEL: Record<string, string> = { invoice: "Invoice", payment: "Payment", sales_receipt: "Sales receipt", credit_memo: "Credit memo", estimate: "Estimate" };
export const txnHref = (type: string, id: string) =>
  type === "invoice" ? `/sales/invoices/${id}` : type === "payment" ? `/sales/payments/${id}`
  : type === "journal_entry" ? `/accounting/journal-entries/${id}` : type === "transfer" ? `/accounting/transfers/${id}` : `/sales`;

export async function TxnView({ id, expect, saved }: { id: string; expect: "invoice" | "payment"; saved: boolean }) {
  const { db, company, today } = await appContext();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <Missing what="transaction" back={{ href: "/sales", label: "Sales" }} />;
  const t = await getTransaction(db, company.id, id, today);
  if (!t || t.txn_type !== expect) return <Missing what="transaction" back={{ href: "/sales", label: "Sales" }} />;
  const status = (t.is_overdue ? "overdue" : t.status) as Status;
  const title = `${TYPE_LABEL[t.txn_type]}${t.doc_number ? ` ${t.doc_number}` : ""}`;
  return (
    <>
      <PageHeader
        title={title}
        description={<>{t.contact.display_name} · {formatDate(t.txn_date)}</>}
        actions={
          <>
            {can(company.role, "write") && <TxnActions id={t.id} label={title} voided={t.status === "voided"} afterDelete="/sales" />}
            {t.txn_type === "invoice" && t.balance_cents > 0 && t.status !== "voided" ? (
              <Link href={`/sales/payments/new?customer=${t.contact.id}&invoice=${t.id}`} className={buttonStyles()}>Receive payment</Link>
            ) : (
              <Link href="/sales/invoices/new" className={buttonStyles({ variant: "secondary" })}>New invoice</Link>
            )}
          </>
        }
      />
      <PageBody className="flex max-w-5xl flex-col gap-6">
        {t.status === "voided" && <Banner tone="warning" title={`${title} is void`}>Its amounts are out of your books. It stays here for the record.</Banner>}
        {saved && <Banner tone="success" title={`${title} saved`}>It’s in your books now. Reports already include it.</Banner>}
        <div className="grid gap-4 sm:grid-cols-3">
          <Card title="Status"><StatusPill status={status} label={t.txn_type === "payment" && t.status === "open" ? "Not deposited" : undefined} detail={t.is_overdue && t.due_date ? `due ${formatDate(t.due_date)}` : undefined} /></Card>
          <Card title={t.txn_type === "invoice" ? "Balance due" : "Unapplied"}><Amount cents={t.balance_cents} className="text-xl font-bold" /></Card>
          <Card title="Total"><Amount cents={t.total_cents} className="text-xl font-bold" /></Card>
        </div>
        <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted">Customer</dt><dd className="break-words">{t.contact.display_name}</dd>
          <dt className="text-muted">Date</dt><dd className="num">{formatDate(t.txn_date)}</dd>
          {t.due_date && <><dt className="text-muted">Due</dt><dd className="num">{formatDate(t.due_date)}{t.terms ? ` (${t.terms})` : ""}</dd></>}
          {t.txn_type === "payment" && t.account && <><dt className="text-muted">Deposited to</dt><dd>{t.account}</dd></>}
        </dl>

        {t.lines.length > 0 && (
          <div className="rounded-lg border border-border">
            <Table>
              <THead><tr><Th>#</Th><Th>Product or service</Th><Th>Description</Th><Th numeric>Qty</Th><Th numeric>Rate</Th><Th numeric>Amount</Th></tr></THead>
              <TBody>
                {t.lines.map((l) => (
                  <Tr key={l.line_no}>
                    <Td className="num text-muted">{l.line_no}</Td><Td>{l.item}</Td><Td className="text-muted">{l.description}</Td>
                    <Td numeric>{l.qty ? Number(l.qty).toString() : ""}</Td>
                    <Td numeric>{l.rate_cents ? <Amount cents={Number(l.rate_cents)} /> : ""}</Td>
                    <Td numeric><Amount cents={l.amount_cents} /></Td>
                  </Tr>
                ))}
              </TBody>
              <TFoot><tr><Td colSpan={5}>Total</Td><Td numeric><Amount cents={t.total_cents} /></Td></tr></TFoot>
            </Table>
          </div>
        )}

        <section aria-labelledby="linked">
          <h2 id="linked" className="mb-2 text-sm font-semibold">{t.txn_type === "invoice" ? "Payments received" : "Applied to"}</h2>
          {t.links.length === 0 ? (
            <p className="text-sm text-muted">{t.txn_type === "invoice" ? "No payments yet." : "Not applied to any invoice. It stays as a credit for this customer."}</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {t.links.map((l) => (
                <li key={l.id + l.direction} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
                  <Link href={txnHref(l.txn_type, l.id)} className="text-accent hover:underline">
                    {TYPE_LABEL[l.txn_type]}{l.doc_number ? ` ${l.doc_number}` : ""} · <span className="num">{formatDate(l.txn_date)}</span>
                  </Link>
                  <Amount cents={l.amount_cents} />
                </li>
              ))}
            </ul>
          )}
        </section>

        {(t.customer_memo || t.private_note) && (
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            {t.customer_memo && <div><dt className="text-xs text-muted">Message on the invoice</dt><dd className="whitespace-pre-wrap">{t.customer_memo}</dd></div>}
            {t.private_note && <div><dt className="text-xs text-muted">Internal note</dt><dd className="whitespace-pre-wrap">{t.private_note}</dd></div>}
          </dl>
        )}
      </PageBody>
    </>
  );
}
