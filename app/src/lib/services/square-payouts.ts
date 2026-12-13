import type { Db, Queryable } from "@/lib/db/core";

type DbWithTx = Pick<Db, "transaction" | "query">;
import { addFromFeed, matchFromFeed } from "./banking";
import { UserError } from "./lists";

/**
 * Square payouts, each beside the deposit it made at the bank.
 *
 * Square's own account in the books fills with sales (+), fees (−), refunds (−) and payouts (−). A
 * payout is a transfer from it to a bank account; that bank's statement shows the same money as a
 * deposit. Count the deposit as income as well and the sales are in the books twice.
 */

export type PayoutState =
  /** a transfer, and the bank's own line is settled by it */
  | "matched"
  /** a transfer; the bank's statement isn't in the books yet (or that day's line hasn't come) */
  | "recorded"
  /** not recorded, and a bank deposit of the same amount is waiting in For review */
  | "deposit_found"
  /** not recorded as a transfer, and a deposit of the same amount was added as income */
  | "counted_as_income"
  /** not recorded, and no deposit of that amount in the books yet */
  | "no_deposit";

export type PayoutRow = {
  lineId: string;
  date: string;
  cents: number;
  location: string | null;
  state: PayoutState;
  /** what Square says it paid out, when it's been read */
  read: boolean;
  sales: { count: number; cents: number };
  fees: number;
  refunds: { count: number; cents: number };
  /** what Square kept to repay a loan */
  loan: number;
  /** adjustments and anything Square listed that isn't a sale, fee, refund or loan repayment */
  other: number;
  transferId: string | null;
  /** the bank side: the line in another account, settled or waiting */
  deposit: { lineId: string; account: string; accountId: string; date: string; description: string; transactionId: string | null; txnType: string | null } | null;
};

export type PayoutSummary = {
  connectionId: string;
  name: string;
  accountId: string;
  accountName: string;
  /** the Square account's balance in the books */
  balance: number;
  /** sales, fees and refunds since the newest payout: normal, the next payout brings them */
  waiting: { count: number; cents: number; since: string | null };
  /** older sales, fees and refunds that no payout read so far paid out */
  unexplained: { count: number; cents: number };
  /** payouts whose contents haven't been read from Square yet */
  unread: number;
  payouts: PayoutRow[];
};

const DAYS = 3;

export async function squarePayouts(db: Queryable, companyId: string, opts: { limit?: number } = {}): Promise<PayoutSummary[]> {
  const conns = (await db.query<{ id: string; name: string; bank_account_id: string; account_id: string; account_name: string }>(
    `select c.id, c.institution_name as name, b.id as bank_account_id, b.account_id, a.name as account_name
       from bank_connections c join bank_accounts b on b.connection_id = c.id join accounts a on a.id = b.account_id
      where c.company_id = $1 and c.provider = 'square' order by c.created_at`, [companyId],
  )).rows;
  const out: PayoutSummary[] = [];
  for (const c of conns) {
    const pos = (await db.query<{
      id: string; external_id: string; posted_date: string; amount_cents: string; location: string | null; status: string;
      resolved_transaction_id: string | null; txn_type: string | null; payout_read_at: string | null; payout_other_cents: string | null; payout_loan_cents: string | null;
      sales_n: number; sales: string; fees: string; refunds_n: number; refunds: string;
    }>(
      `select po.id, po.external_id, po.posted_date::text, po.amount_cents, lo.name as location, po.status, po.resolved_transaction_id,
              t.txn_type, po.payout_read_at::text, po.payout_other_cents, po.payout_loan_cents,
              count(x.id) filter (where x.external_id like 'square:pay:%')::int as sales_n,
              coalesce(sum(x.amount_cents) filter (where x.external_id like 'square:pay:%'), 0) as sales,
              coalesce(sum(x.amount_cents) filter (where x.external_id like 'square:fee:%' or x.external_id like 'square:reffee:%'), 0) as fees,
              count(x.id) filter (where x.external_id like 'square:ref:%')::int as refunds_n,
              coalesce(sum(x.amount_cents) filter (where x.external_id like 'square:ref:%'), 0) as refunds
         from bank_feed_txns po
         left join locations lo on lo.id = po.location_id
         left join transactions t on t.id = po.resolved_transaction_id and t.voided_at is null
         left join bank_feed_txns x on x.bank_account_id = po.bank_account_id and x.square_payout = po.external_id and x.status <> 'removed'
        where po.bank_account_id = $1 and po.external_id like 'square:po:%' and po.status <> 'removed'
        group by po.id, lo.name, t.txn_type
        order by po.posted_date desc, po.external_id desc limit $2`,
      [c.bank_account_id, opts.limit ?? 200],
    )).rows;

    const payouts: PayoutRow[] = [];
    for (const p of pos) {
      const cents = -Number(p.amount_cents);
      const isTransfer = p.txn_type === "transfer";
      let deposit: PayoutRow["deposit"] = null;
      let state: PayoutState;
      if (isTransfer) {
        // the bank's line, settled by the same transfer
        const d = (await db.query<{ id: string; account: string; account_id: string; posted_date: string; description: string }>(
          `select f.id, a.name as account, a.id as account_id, f.posted_date::text, f.description from bank_feed_txns f
             join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
            where f.company_id = $1 and f.resolved_transaction_id = $2 and f.id <> $3 limit 1`,
          [companyId, p.resolved_transaction_id, p.id],
        )).rows[0];
        if (d) deposit = { lineId: d.id, account: d.account, accountId: d.account_id, date: d.posted_date, description: d.description, transactionId: p.resolved_transaction_id, txnType: "transfer" };
        else {
          // the statement came in after the transfer was recorded: its line waits in For review
          const w = (await db.query<{ id: string; account: string; account_id: string; posted_date: string; description: string }>(
            `select f.id, a.name as account, a.id as account_id, f.posted_date::text, f.description from bank_feed_txns f
               join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
              where f.company_id = $1 and f.status = 'for_review' and f.amount_cents = $3 and abs(f.posted_date - $4::date) <= ${DAYS}
                and b.account_id in (select account_id from ledger_entries where transaction_id = $2 and debit_cents > 0)
              order by abs(f.posted_date - $4::date), f.id limit 1`,
            [companyId, p.resolved_transaction_id, cents, p.posted_date],
          )).rows[0];
          if (w) deposit = { lineId: w.id, account: w.account, accountId: w.account_id, date: w.posted_date, description: w.description, transactionId: null, txnType: null };
        }
        state = d ? "matched" : "recorded";
      } else {
        // a deposit of the same amount near the payout's arrival, in an account Square doesn't fill:
        // one still to review first, then one already added (as income, which double counts)
        const d = (await db.query<{ id: string; account: string; account_id: string; posted_date: string; description: string; status: string; resolved_transaction_id: string | null; txn_type: string | null }>(
          `select f.id, a.name as account, a.id as account_id, f.posted_date::text, f.description, f.status, f.resolved_transaction_id, t.txn_type
             from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
             left join transactions t on t.id = f.resolved_transaction_id
            where f.company_id = $1 and b.id <> $2 and f.amount_cents = $3 and abs(f.posted_date - $4::date) <= ${DAYS}
              and f.status in ('for_review', 'categorized') and (t.id is null or t.txn_type <> 'transfer')
            order by (f.status = 'for_review') desc, (f.description ~* 'square|activit') desc, abs(f.posted_date - $4::date), f.id limit 1`,
          [companyId, c.bank_account_id, cents, p.posted_date],
        )).rows[0];
        if (d) deposit = { lineId: d.id, account: d.account, accountId: d.account_id, date: d.posted_date, description: d.description, transactionId: d.resolved_transaction_id, txnType: d.txn_type };
        state = !d ? "no_deposit" : d.status === "for_review" ? "deposit_found" : "counted_as_income";
      }
      const sales = Number(p.sales), fees = Number(p.fees), refunds = Number(p.refunds), loan = Number(p.payout_loan_cents ?? 0);
      payouts.push({
        lineId: p.id, date: p.posted_date, cents, location: p.location, state, read: !!p.payout_read_at,
        sales: { count: p.sales_n, cents: sales }, fees, refunds: { count: p.refunds_n, cents: refunds },
        // what the payout holds beyond the lines here: Square's own adjustments, or sales from before the feed's start
        loan, other: p.payout_read_at ? cents - (sales + fees + refunds) + loan : 0,
        transferId: isTransfer ? p.resolved_transaction_id : null, deposit,
      });
    }

    const totals = (await db.query<{ balance: string; newest: string | null; unread: number }>(
      `select coalesce((select sum(debit_cents - credit_cents) from ledger_entries where account_id = $2), 0) as balance,
              (select max(posted_date)::text from bank_feed_txns where bank_account_id = $1 and external_id like 'square:po:%' and payout_read_at is not null and status <> 'removed') as newest,
              (select count(*)::int from bank_feed_txns where bank_account_id = $1 and external_id like 'square:po:%' and payout_read_at is null and status <> 'removed') as unread`,
      [c.bank_account_id, c.account_id],
    )).rows[0];
    // Square pays a day's sales out a day or two later, so lines from just before the newest payout
    // are usually in the next one
    const cut = totals.newest;
    const loose = (await db.query<{ waiting_n: number; waiting: string; old_n: number; old: string }>(
      `select count(*) filter (where $2::date is null or posted_date > $2::date - 2)::int as waiting_n,
              coalesce(sum(amount_cents) filter (where $2::date is null or posted_date > $2::date - 2), 0) as waiting,
              count(*) filter (where $2::date is not null and posted_date <= $2::date - 2)::int as old_n,
              coalesce(sum(amount_cents) filter (where $2::date is not null and posted_date <= $2::date - 2), 0) as old
         from bank_feed_txns where bank_account_id = $1 and square_payout is null and status <> 'removed'
          and (external_id like 'square:pay:%' or external_id like 'square:fee:%' or external_id like 'square:ref:%' or external_id like 'square:reffee:%')`,
      [c.bank_account_id, cut],
    )).rows[0];
    out.push({
      connectionId: c.id, name: c.name, accountId: c.account_id, accountName: c.account_name, balance: Number(totals.balance),
      waiting: { count: loose.waiting_n, cents: Number(loose.waiting), since: cut },
      unexplained: { count: loose.old_n, cents: Number(loose.old) },
      unread: totals.unread, payouts,
    });
  }
  return out;
}

/**
 * Record a payout as the transfer it is: from the Square account to the bank account the deposit
 * is in. If that bank line is waiting in For review it's settled by the same transfer.
 */
export async function recordPayout(db: DbWithTx, companyId: string, payoutLineId: string, toAccountId: string): Promise<string> {
  const p = (await db.query<{ amount_cents: string; status: string; external_id: string }>(
    `select amount_cents, status, external_id from bank_feed_txns where id = $1 and company_id = $2`, [payoutLineId, companyId],
  )).rows[0];
  if (!p || !p.external_id.startsWith("square:po:")) throw new UserError("That payout no longer exists");
  if (p.status !== "for_review") throw new UserError("That payout is already in the books. Undo it in Banking first to record it again.");
  const to = (await db.query<{ account_type: string }>(`select account_type from accounts where id = $1 and company_id = $2 and is_active`, [toAccountId, companyId])).rows[0];
  if (!to || to.account_type !== "bank") throw new UserError("Choose the bank account the payout went to", "accountId");
  return addFromFeed(db, companyId, payoutLineId, { splits: [{ accountId: toAccountId, amountCents: -Number(p.amount_cents) }], memo: "Square payout" });
}

/** the payout is already a transfer; settle the bank's waiting deposit line with it */
export async function matchPayoutDeposit(db: DbWithTx, companyId: string, depositLineId: string, transferId: string) {
  const t = (await db.query<{ txn_type: string }>(`select txn_type from transactions where id = $1 and company_id = $2 and voided_at is null`, [transferId, companyId])).rows[0];
  if (t?.txn_type !== "transfer") throw new UserError("That transfer no longer exists");
  await matchFromFeed(db, companyId, depositLineId, { transactionIds: [transferId] });
}
