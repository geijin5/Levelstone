import type { Queryable } from "@/lib/db/core";
import { DEBIT_NORMAL, sortAccountTree, type AccountType } from "./lists";
import { fiscalYearStart, profitAndLoss } from "./reports";

/**
 * M6 reports beyond P&L and balance sheet: general ledger (and transaction detail by account,
 * which is the general ledger for one account), trial balance, and A/R and A/P aging.
 * All read ledger_entries, transactions and transaction_links only.
 */

const PL_TYPES: AccountType[] = ["income", "cost_of_goods_sold", "expense", "other_income", "other_expense"];
const sign = (t: AccountType) => (DEBIT_NORMAL.has(t) ? 1 : -1);
const dayBefore = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
};

// ---------------------------------------------------------------------------
// general ledger
// ---------------------------------------------------------------------------

export type GlLine = {
  transaction_id: string; txn_type: string; doc_number: string | null; txn_date: string; contact: string | null; memo: string | null;
  debit_cents: number; credit_cents: number;
  /** running balance in the account's natural terms */
  balance_cents: number;
};
export type GlAccount = { id: string; label: string; account_type: AccountType; depth: number; opening_cents: number; lines: GlLine[]; closing_cents: number; debit_cents: number; credit_cents: number };
export type GeneralLedger = { from: string; to: string; accounts: GlAccount[]; truncated: boolean };

export const GL_LINE_LIMIT = 5000;

/**
 * every entry in the range, account by account, with each account's opening balance and a running
 * balance. Income and expense accounts open at the start of the fiscal year (they're closed into
 * retained earnings each year); the rest carry their whole history.
 */
export async function generalLedger(db: Queryable, companyId: string, opts: { from: string; to: string; accountId?: string | null; fiscalStartMonth: number }): Promise<GeneralLedger> {
  const { from, to } = opts;
  const fy = fiscalYearStart(from, opts.fiscalStartMonth);
  const accts = (await db.query<{ id: string; name: string; number: string | null; account_type: AccountType; parent_id: string | null; opening: string }>(
    `select a.id, a.name, a.number, a.account_type, a.parent_id,
            coalesce((select sum(l.debit_cents - l.credit_cents) from ledger_entries l
                       where l.account_id = a.id and l.txn_date < $2::date
                         and (a.account_type not in ('income','cost_of_goods_sold','expense','other_income','other_expense') or l.txn_date >= $3::date)), 0)::bigint as opening
       from accounts a where a.company_id = $1 and ($4::uuid is null or a.id = $4)`,
    [companyId, from, fy, opts.accountId ?? null],
  )).rows;
  // an account that isn't in these books (a stale or foreign link): show every account instead
  if (opts.accountId && accts.length === 0) return generalLedger(db, companyId, { ...opts, accountId: null });
  const lines = (await db.query<{ account_id: string; transaction_id: string; txn_type: string; doc_number: string | null; txn_date: string; contact: string | null; memo: string | null; debit_cents: string; credit_cents: string }>(
    `select l.account_id, t.id as transaction_id, t.txn_type, t.doc_number, l.txn_date::text as txn_date,
            coalesce(c.display_name, tc.display_name) as contact, coalesce(l.memo, t.private_note) as memo, l.debit_cents, l.credit_cents
       from ledger_entries l join transactions t on t.id = l.transaction_id
       left join contacts c on c.id = l.contact_id left join contacts tc on tc.id = t.contact_id
       left join transaction_lines tl on tl.id = l.transaction_line_id
      where l.company_id = $1 and l.txn_date between $2::date and $3::date and ($4::uuid is null or l.account_id = $4)
      -- a document's lines in the order they were typed (its own totals after them), so the running balance is the same every time
      order by l.txn_date, t.created_at, t.id, tl.line_no nulls last, l.id
      limit ${GL_LINE_LIMIT + 1}`,
    [companyId, from, to, opts.accountId ?? null],
  )).rows;
  const truncated = lines.length > GL_LINE_LIMIT;
  const byAccount = new Map<string, typeof lines>();
  for (const l of lines.slice(0, GL_LINE_LIMIT)) byAccount.set(l.account_id, [...(byAccount.get(l.account_id) ?? []), l]);
  const out: GlAccount[] = [];
  for (const a of sortAccountTree(accts)) {
    const s = sign(a.account_type);
    const opening = s * Number(a.opening) + 0;
    const ls = byAccount.get(a.id) ?? [];
    // all accounts: only those with entries in the period; one account: always, even if quiet
    if (!ls.length && !opts.accountId) continue;
    let bal = opening, dr = 0, cr = 0;
    const gl = ls.map((l) => {
      const d = Number(l.debit_cents), c = Number(l.credit_cents);
      bal += s * (d - c); dr += d; cr += c;
      return { transaction_id: l.transaction_id, txn_type: l.txn_type, doc_number: l.doc_number, txn_date: l.txn_date, contact: l.contact, memo: l.memo, debit_cents: d, credit_cents: c, balance_cents: bal };
    });
    out.push({ id: a.id, label: a.number ? `${a.number} ${a.name}` : a.name, account_type: a.account_type, depth: a.depth, opening_cents: opening, lines: gl, closing_cents: bal, debit_cents: dr, credit_cents: cr });
  }
  return { from, to, accounts: out, truncated };
}

// ---------------------------------------------------------------------------
// trial balance
// ---------------------------------------------------------------------------

export type TrialBalance = { asOf: string; rows: { id: string | null; label: string; debit_cents: number; credit_cents: number }[]; debit_cents: number; credit_cents: number };

/** every account's debit or credit balance on a date; income and expenses for this fiscal year, earlier years as retained earnings */
export async function trialBalance(db: Queryable, companyId: string, asOf: string, fiscalStartMonth: number): Promise<TrialBalance> {
  const fy = fiscalYearStart(asOf, fiscalStartMonth);
  const r = await db.query<{ id: string; name: string; number: string | null; account_type: AccountType; parent_id: string | null; net: string }>(
    `select a.id, a.name, a.number, a.account_type, a.parent_id,
            coalesce(sum(l.debit_cents - l.credit_cents), 0)::bigint as net
       from accounts a left join ledger_entries l on l.account_id = a.id and l.txn_date <= $2::date
            and (a.account_type <> all($4) or l.txn_date >= $3::date)
      where a.company_id = $1 group by a.id`,
    [companyId, asOf, fy, PL_TYPES],
  );
  const rows: TrialBalance["rows"] = [];
  for (const a of sortAccountTree(r.rows)) {
    const n = Number(a.net);
    if (n === 0) continue;
    rows.push({ id: a.id, label: a.number ? `${a.number} ${a.name}` : a.name, debit_cents: n > 0 ? n : 0, credit_cents: n < 0 ? -n : 0 });
  }
  const prior = (await profitAndLoss(db, companyId, "0001-01-01", dayBefore(fy))).netIncome;
  if (prior !== 0) rows.push({ id: null, label: "Retained earnings (prior years)", debit_cents: prior < 0 ? -prior : 0, credit_cents: prior > 0 ? prior : 0 });
  return { asOf, rows, debit_cents: rows.reduce((s, x) => s + x.debit_cents, 0), credit_cents: rows.reduce((s, x) => s + x.credit_cents, 0) };
}

// ---------------------------------------------------------------------------
// aging
// ---------------------------------------------------------------------------

export const BUCKETS = ["Current", "1 to 30 days", "31 to 60 days", "61 to 90 days", "Over 90 days"] as const;
export type AgingDoc = { id: string; txn_type: string; doc_number: string | null; txn_date: string; due_date: string | null; days_late: number; bucket: number; open_cents: number };
export type AgingContact = { contact_id: string; name: string; buckets: number[]; total_cents: number; docs: AgingDoc[] };
export type Aging = { kind: "ar" | "ap"; asOf: string; contacts: AgingContact[]; buckets: number[]; total_cents: number };

const bucketOf = (late: number) => (late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4);

/**
 * what was open on a date: each invoice (or bill) less what was paid or credited against it by then,
 * and each credit less what of it had been used by then, aged by days past due.
 */
export async function aging(db: Queryable, companyId: string, kind: "ar" | "ap", asOf: string): Promise<Aging> {
  const [doc, credit] = kind === "ar" ? ["invoice", "credit_memo"] : ["bill", "vendor_credit"];
  const r = await db.query<{ id: string; txn_type: string; doc_number: string | null; txn_date: string; due_date: string | null; contact_id: string; name: string; open: string }>(
    `select t.id, t.txn_type, t.doc_number, t.txn_date::text as txn_date, t.due_date::text as due_date, t.contact_id, c.display_name as name,
            case when t.txn_type = $3 then
              t.total_cents - coalesce((select sum(k.amount_cents) from transaction_links k join transactions f on f.id = k.from_transaction_id
                                         where k.to_transaction_id = t.id and k.link_type in ('payment_application','credit_application')
                                           and f.voided_at is null and f.txn_date <= $2::date), 0)
            else
              -(t.total_cents - coalesce((select sum(k.amount_cents) from transaction_links k join transactions d on d.id = k.to_transaction_id
                                           where k.from_transaction_id = t.id and k.link_type = 'credit_application'
                                             and d.voided_at is null and d.txn_date <= $2::date), 0))
            end::bigint as open
       from transactions t join contacts c on c.id = t.contact_id
      where t.company_id = $1 and t.txn_type in ($3, $4) and t.voided_at is null and t.status <> 'draft' and t.txn_date <= $2::date
      order by c.display_name, coalesce(t.due_date, t.txn_date), t.doc_number`,
    [companyId, asOf, doc, credit],
  );
  const asOfMs = Date.parse(asOf);
  const byContact = new Map<string, AgingContact>();
  for (const x of r.rows) {
    const open = Number(x.open);
    if (open === 0) continue;
    const late = x.txn_type === doc ? Math.round((asOfMs - Date.parse(x.due_date ?? x.txn_date)) / 86400000) : 0;
    const b = bucketOf(late);
    const c = byContact.get(x.contact_id) ?? { contact_id: x.contact_id, name: x.name, buckets: [0, 0, 0, 0, 0], total_cents: 0, docs: [] };
    c.buckets[b] += open;
    c.total_cents += open;
    c.docs.push({ id: x.id, txn_type: x.txn_type, doc_number: x.doc_number, txn_date: x.txn_date, due_date: x.due_date, days_late: Math.max(0, late), bucket: b, open_cents: open });
    byContact.set(x.contact_id, c);
  }
  const contacts = [...byContact.values()].filter((c) => c.docs.length);
  return {
    kind, asOf, contacts,
    buckets: [0, 1, 2, 3, 4].map((i) => contacts.reduce((s, c) => s + c.buckets[i], 0)),
    total_cents: contacts.reduce((s, c) => s + c.total_cents, 0),
  };
}
