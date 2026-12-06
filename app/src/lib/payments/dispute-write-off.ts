import type { Db, Queryable } from "@/lib/db/core";
import { systemAccountId } from "@/lib/services/company";
import { insertEntries, refreshInvoiceBalance } from "@/lib/services/transactions";
import { UserError } from "@/lib/services/lists";

/**
 * After a lost card dispute the invoice is open again for what the bank took back. If the business
 * won't chase the customer for it, it writes it off: a credit memo against Bad debts (an expense),
 * applied to the invoice. A/R goes down, the loss shows as an expense, and the invoice is closed.
 * The credit memo is ordinary: voiding it opens the invoice again.
 */

const fmt = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type WriteOffCandidate = { disputeId: string; invoiceId: string; docNumber: string | null; customer: string | null; amountCents: number };

/** lost disputes whose invoice still owes some of what the dispute took, and aren't written off yet */
export async function disputesToWriteOff(db: Queryable, companyId: string, invoiceId?: string): Promise<WriteOffCandidate[]> {
  const r = await db.query<{ stripe_dispute_id: string; invoice_id: string; doc_number: string | null; customer: string | null; amount: string }>(
    `select d.stripe_dispute_id, d.invoice_id, t.doc_number, c.display_name as customer,
            least(t.balance_cents, d.taken_cents - d.returned_cents)::text as amount
       from stripe_disputes d
       join transactions t on t.id = d.invoice_id and t.voided_at is null
       left join contacts c on c.id = t.contact_id
      where d.company_id = $1 and d.status = 'lost' and ($2::uuid is null or d.invoice_id = $2)
        and least(t.balance_cents, d.taken_cents - d.returned_cents) > 0
        and not exists (select 1 from transactions w where w.company_id = d.company_id and w.txn_type = 'credit_memo' and w.voided_at is null
                         and w.details->>'stripe' = 'dispute_write_off' and w.details->>'dispute_id' = d.stripe_dispute_id)
      order by d.updated_at desc`,
    [companyId, invoiceId ?? null],
  );
  return r.rows.map((x) => ({ disputeId: x.stripe_dispute_id, invoiceId: x.invoice_id, docNumber: x.doc_number, customer: x.customer, amountCents: Number(x.amount) }));
}

/** the expense for debts that won't be collected: one the business already has, or "Bad debts" */
async function badDebtAccount(tx: Queryable, companyId: string): Promise<string> {
  const found = (await tx.query<{ id: string }>(
    `select id from accounts where company_id = $1 and account_type = 'expense' and is_active and (detail_type = 'bad_debts' or lower(name) in ('bad debts','bad debt'))
      order by detail_type = 'bad_debts' desc, number nulls last limit 1`, [companyId],
  )).rows[0];
  if (found) return found.id;
  return (await tx.query<{ id: string }>(
    `insert into accounts (company_id, name, account_type, detail_type) values ($1, 'Bad debts', 'expense', 'bad_debts') returning id`, [companyId],
  )).rows[0].id;
}

/** write off what a lost dispute left owing on its invoice. Returns the credit memo's id. */
export async function writeOffDispute(db: Pick<Db, "transaction">, companyId: string, disputeId: string, txnDate: string): Promise<string> {
  return db.transaction(async (tx) => {
    const c = (await disputesToWriteOff(tx, companyId)).find((x) => x.disputeId === disputeId);
    if (!c) {
      const d = (await tx.query<{ status: string }>(`select status from stripe_disputes where company_id = $1 and stripe_dispute_id = $2`, [companyId, disputeId])).rows[0];
      if (!d) throw new UserError("That dispute isn’t in these books");
      if (d.status !== "lost") throw new UserError("Only a lost dispute can be written off. While the bank is still deciding, the money may come back.");
      throw new UserError("Nothing is left to write off: the invoice is already paid, credited or written off");
    }
    const inv = (await tx.query<{ contact_id: string; txn_date: string }>(
      `select contact_id, txn_date::text from transactions where id = $1 and company_id = $2 for update`, [c.invoiceId, companyId],
    )).rows[0];
    if (txnDate < inv.txn_date) throw new UserError("The write-off can’t be dated before the invoice", "txnDate");

    const label = `Invoice ${c.docNumber ?? ""}`.trim();
    const ar = await systemAccountId(tx, companyId, "accounts_receivable");
    const bad = await badDebtAccount(tx, companyId);
    const doc = (await tx.query<{ n: string }>(`select next_doc_number($1, 'credit_memo') as n`, [companyId])).rows[0].n;
    const id = (await tx.query<{ id: string }>(
      `insert into transactions (company_id, txn_type, doc_number, txn_date, contact_id, account_id, subtotal_cents, total_cents, balance_cents,
                                 status, private_note, details, created_by, updated_by)
       values ($1,'credit_memo',$2,$3,$4,$5,$6,$6,0,'closed',$7,$8::jsonb,app_auth.uid(),app_auth.uid()) returning id`,
      [companyId, doc, txnDate, inv.contact_id, ar, c.amountCents,
       `Written off: the customer’s bank decided card dispute ${disputeId} against you, so the ${fmt(c.amountCents)} it took back from ${label} won’t be collected.`,
       JSON.stringify({ stripe: "dispute_write_off", dispute_id: disputeId })],
    )).rows[0].id;
    await tx.query(
      `insert into transaction_lines (company_id, transaction_id, line_no, line_kind, account_id, description, qty, rate_cents, amount_cents)
       values ($1,$2,1,'category',$3,$4,1,$5,$6)`,
      [companyId, id, bad, `Lost card dispute on ${label}`, c.amountCents, c.amountCents],
    );
    try {
      await insertEntries(tx as never, companyId, id, txnDate, [
        { accountId: bad, debitCents: c.amountCents, creditCents: 0, contactId: inv.contact_id, memo: `Written off: ${label}` },
        { accountId: ar, debitCents: 0, creditCents: c.amountCents, contactId: inv.contact_id, memo: `Written off: ${label}` },
      ], new Map());
    } catch (e) {
      if (String((e as Error)?.message).includes("books are closed")) throw new UserError("That date is in a closed period. Choose a date after your books’ closing date.", "txnDate");
      throw e;
    }
    await tx.query(
      `insert into transaction_links (company_id, from_transaction_id, to_transaction_id, link_type, amount_cents) values ($1,$2,$3,'credit_application',$4)`,
      [companyId, id, c.invoiceId, c.amountCents],
    );
    await refreshInvoiceBalance(tx, c.invoiceId);
    return id;
  });
}
