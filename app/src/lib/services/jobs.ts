import "server-only";
import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * Jobs: tag invoices, receipts, bills and expenses with a job to see what it earned, what it
 * cost and what's left. Income and costs come straight from the ledger, so a sale of stock counts
 * its cost of goods too, and a voided transaction drops out.
 */
export const jobInput = z.object({
  name: z.string().trim().min(1, "Enter a name").max(100, "Keep the name under 100 characters"),
  customerId: z.string().uuid().nullable().optional().transform((v) => v || null),
  notes: z.string().trim().max(2000).nullable().optional().transform((v) => v || null),
});

export type JobRow = { id: string; name: string; customer_id: string | null; customer: string | null; status: "active" | "done"; notes: string | null; income_cents: number; cost_cents: number; profit_cents: number; txns: number };

const TOTALS = `
  coalesce(sum(e.credit_cents - e.debit_cents) filter (where a.account_type in ('income','other_income')), 0)::text as income_cents,
  coalesce(sum(e.debit_cents - e.credit_cents) filter (where a.account_type in ('cost_of_goods_sold','expense','other_expense')), 0)::text as cost_cents`;

export async function listJobs(db: Queryable, companyId: string, opts: { status?: "active" | "done" | "all" } = {}): Promise<JobRow[]> {
  const r = await db.query<Omit<JobRow, "income_cents" | "cost_cents" | "profit_cents"> & { income_cents: string; cost_cents: string }>(
    `select j.id, j.name, j.customer_id, c.display_name as customer, j.status, j.notes,
            (select count(*)::int from transactions t where t.job_id = j.id and t.voided_at is null) as txns,
            ${TOTALS}
       from jobs j
       left join contacts c on c.id = j.customer_id
       left join transactions t on t.job_id = j.id and t.voided_at is null
       left join ledger_entries e on e.transaction_id = t.id
       left join accounts a on a.id = e.account_id
      where j.company_id = $1 and ($2 = 'all' or j.status = $2)
      group by j.id, c.display_name
      order by j.status, lower(j.name)`,
    [companyId, opts.status ?? "active"],
  );
  return r.rows.map((j) => ({ ...j, income_cents: Number(j.income_cents), cost_cents: Number(j.cost_cents), profit_cents: Number(j.income_cents) - Number(j.cost_cents) }));
}

export async function getJob(db: Queryable, companyId: string, id: string): Promise<JobRow | null> {
  return (await listJobs(db, companyId, { status: "all" })).find((j) => j.id === id) ?? null;
}

export type JobTxn = { id: string; txn_type: string; doc_number: string | null; txn_date: string; contact: string | null; income_cents: number; cost_cents: number };
export async function jobTransactions(db: Queryable, companyId: string, jobId: string): Promise<JobTxn[]> {
  const r = await db.query<Omit<JobTxn, "income_cents" | "cost_cents"> & { income_cents: string; cost_cents: string }>(
    `select t.id, t.txn_type, t.doc_number, t.txn_date::text as txn_date, c.display_name as contact, ${TOTALS}
       from transactions t
       left join contacts c on c.id = t.contact_id
       left join ledger_entries e on e.transaction_id = t.id
       left join accounts a on a.id = e.account_id
      where t.company_id = $1 and t.job_id = $2 and t.voided_at is null
      group by t.id, c.display_name
      order by t.txn_date desc, t.created_at desc`,
    [companyId, jobId],
  );
  return r.rows.map((t) => ({ ...t, income_cents: Number(t.income_cents), cost_cents: Number(t.cost_cents) }));
}

async function checkCustomer(db: Queryable, companyId: string, id: string | null) {
  if (id && !(await db.query(`select 1 from contacts where id = $1 and company_id = $2 and kind = 'customer'`, [id, companyId])).rows.length) throw new UserError("Choose a customer", "customerId");
}
const dupe = (e: unknown) => (e as { code?: string }).code === "23505";

export async function createJob(db: Queryable, companyId: string, raw: z.input<typeof jobInput>): Promise<string> {
  const j = jobInput.parse(raw);
  await checkCustomer(db, companyId, j.customerId);
  try {
    return (await db.query<{ id: string }>(`insert into jobs (company_id, name, customer_id, notes) values ($1, $2, $3, $4) returning id`, [companyId, j.name, j.customerId, j.notes])).rows[0].id;
  } catch (e) {
    if (dupe(e)) throw new UserError("There's already a job with that name", "name");
    throw e;
  }
}

export async function updateJob(db: Queryable, companyId: string, id: string, raw: z.input<typeof jobInput> & { status?: "active" | "done" }) {
  const j = jobInput.parse(raw);
  await checkCustomer(db, companyId, j.customerId);
  try {
    const r = await db.query(`update jobs set name = $3, customer_id = $4, notes = $5, status = coalesce($6, status) where id = $1 and company_id = $2 returning id`,
      [id, companyId, j.name, j.customerId, j.notes, raw.status ?? null]);
    if (!r.rows.length) throw new UserError("That job no longer exists");
  } catch (e) {
    if (dupe(e)) throw new UserError("There's already a job with that name", "name");
    throw e;
  }
}

export async function setJobStatus(db: Queryable, companyId: string, id: string, status: "active" | "done") {
  const r = await db.query(`update jobs set status = $3 where id = $1 and company_id = $2 returning id`, [id, companyId, status]);
  if (!r.rows.length) throw new UserError("That job no longer exists");
}

/** deleting a job keeps its transactions; they just lose the tag */
export async function deleteJob(db: Queryable, companyId: string, id: string) {
  const r = await db.query(`delete from jobs where id = $1 and company_id = $2 returning id`, [id, companyId]);
  if (!r.rows.length) throw new UserError("That job no longer exists");
}

/** puts a transaction on a job, or takes it off (null). Voided ones can't change. */
export async function setTransactionJob(db: Queryable, companyId: string, txnId: string, jobId: string | null) {
  if (jobId && !(await db.query(`select 1 from jobs where id = $1 and company_id = $2`, [jobId, companyId])).rows.length) throw new UserError("Choose a job");
  const r = await db.query(`update transactions set job_id = $3 where id = $1 and company_id = $2 and voided_at is null returning id`, [txnId, companyId, jobId]);
  if (!r.rows.length) throw new UserError("That transaction can't be changed");
}

/** for the picker on a transaction: its job, and the jobs to choose from (active ones, plus its own) */
export async function jobChoices(db: Queryable, companyId: string, txnId: string): Promise<{ current: string | null; jobs: { id: string; name: string }[] }> {
  const current = (await db.query<{ job_id: string | null }>(`select job_id from transactions where id = $1 and company_id = $2`, [txnId, companyId])).rows[0]?.job_id ?? null;
  const jobs = (await db.query<{ id: string; name: string }>(
    `select id, name from jobs where company_id = $1 and (status = 'active' or id = $2) order by lower(name)`, [companyId, current],
  )).rows;
  return { current, jobs };
}
