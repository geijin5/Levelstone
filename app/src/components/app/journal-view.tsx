import { Missing } from "./missing";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { Amount, Banner, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, formatDate } from "@/components/ui";
import { PageBody, PageHeader } from "./page-header";
import { TxnActions } from "./txn-actions";
import { ReconciledNotice } from "./reconciled-notice";
import { Attachments } from "./attachments";
import { Pencil } from "lucide-react";

/**
 * Read view for journal entries and transfers: the lines they posted. Voided ones keep their typed
 * lines (from transaction_lines / the header) so you can still see what they were.
 */
export async function JournalView({ id, expect, saved }: { id: string; expect: "journal_entry" | "transfer"; saved: boolean }) {
  const { db, company } = await appContext();
  if (!isUuid(id)) return <Missing what="transaction" back={{ href: "/accounting/accounts", label: "Chart of accounts" }} />;
  const h = (await db.query<{ doc_number: string | null; txn_date: string; total_cents: number; private_note: string | null; is_adjusting: boolean; voided: boolean; from_name: string | null; to_name: string | null; from_id: string | null; to_id: string | null }>(
    `select t.doc_number, t.txn_date::text as txn_date, t.total_cents, t.private_note, t.is_adjusting, t.voided_at is not null as voided,
            fa.name as from_name, ta.name as to_name, fa.id as from_id, ta.id as to_id
       from transactions t left join accounts fa on fa.id = t.account_id left join accounts ta on ta.id = t.to_account_id
      where t.id = $1 and t.company_id = $2 and t.txn_type = $3`,
    [id, company.id, expect],
  )).rows[0];
  if (!h) return <Missing what="transaction" back={{ href: "/accounting/accounts", label: "Chart of accounts" }} />;
  const lines = expect === "journal_entry"
    ? (await db.query<{ account_id: string; account: string; debit: number; credit: number; description: string | null; contact: string | null }>(
        `select a.id as account_id, a.name as account,
                case when tl.side = 'debit' then tl.amount_cents else 0 end as debit,
                case when tl.side = 'credit' then tl.amount_cents else 0 end as credit,
                tl.description, c.display_name as contact
           from transaction_lines tl join accounts a on a.id = tl.account_id left join contacts c on c.id = tl.contact_id
          where tl.transaction_id = $1 order by tl.line_no`,
        [id],
      )).rows
    : [
        { account_id: h.to_id!, account: h.to_name!, debit: h.total_cents, credit: 0, description: null, contact: null },
        { account_id: h.from_id!, account: h.from_name!, debit: 0, credit: h.total_cents, description: null, contact: null },
      ];
  const title = expect === "journal_entry" ? `Journal entry${h.doc_number ? ` ${h.doc_number}` : ""}` : "Transfer";
  const totalDr = lines.reduce((s, l) => s + Number(l.debit), 0);
  const totalCr = lines.reduce((s, l) => s + Number(l.credit), 0);
  const newHref = expect === "journal_entry" ? "/accounting/journal-entries/new" : "/accounting/transfers/new";
  return (
    <>
      <PageHeader
        title={title}
        description={<>{formatDate(h.txn_date)}{h.is_adjusting && " · adjusting entry"}{expect === "transfer" && h.from_name && ` · ${h.from_name} to ${h.to_name}`}</>}
        actions={<>
          {can(company.role, "write") && !h.voided && (
            <Link href={`${expect === "journal_entry" ? "/accounting/journal-entries" : "/accounting/transfers"}/${id}/edit`} className={buttonStyles({ variant: "secondary" })}><Pencil aria-hidden className="size-4" />Edit</Link>
          )}
          {can(company.role, "write") && <TxnActions id={id} label={title} voided={h.voided} afterDelete="/accounting/accounts" />}
          <Link href={newHref} className={buttonStyles({ variant: "secondary" })}>{expect === "journal_entry" ? "New journal entry" : "New transfer"}</Link>
        </>}
      />
      <PageBody className="flex max-w-5xl flex-col gap-6">
        {h.voided && <Banner tone="warning" title={`${title} is void`}>Its amounts are out of your books. It stays here for the record.</Banner>}
        {saved && !h.voided && <Banner tone="success" title={`${title} saved`}>It’s in your books now. Reports already include it.</Banner>}
        <ReconciledNotice db={db} companyId={company.id} id={id} voided={h.voided} />
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <THead><tr><Th>Account</Th><Th numeric>Debit</Th><Th numeric>Credit</Th><Th>Description</Th><Th>Name</Th></tr></THead>
            <TBody>
              {lines.map((l, i) => (
                <Tr key={i}>
                  <Td><Link href={`/accounting/accounts/${l.account_id}/register`} className="text-accent hover:underline">{l.account}</Link></Td>
                  <Td numeric>{Number(l.debit) ? <Amount cents={Number(l.debit)} /> : ""}</Td>
                  <Td numeric>{Number(l.credit) ? <Amount cents={Number(l.credit)} /> : ""}</Td>
                  <Td className="text-muted">{l.description}</Td>
                  <Td>{l.contact}</Td>
                </Tr>
              ))}
            </TBody>
            <TFoot><tr><Td>Total</Td><Td numeric><Amount cents={totalDr} /></Td><Td numeric><Amount cents={totalCr} /></Td><Td colSpan={2} /></tr></TFoot>
          </Table>
        </div>
        {h.private_note && <div className="text-sm"><div className="text-xs text-muted">Memo</div><p className="whitespace-pre-wrap">{h.private_note}</p></div>}
        <Attachments transactionId={id} canWrite={can(company.role, "write") && !h.voided} />
      </PageBody>
    </>
  );
}
