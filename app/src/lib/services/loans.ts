import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { createAccount, createJournalEntry, type Override } from "./accounting";
import { addFromFeed, undoLine } from "./banking";
import { UserError } from "./lists";

/**
 * Square Loans. Square lends an amount for a fixed fee and takes it back out of card sales before
 * paying out, so the repayments are on no bank statement: in the books they're sales that stay in the
 * Square account. Each payout says how much was kept (square-feed.ts reads it), and here that becomes
 * a monthly journal entry: part repays what was borrowed, part is the fee, in the proportion the two
 * were agreed in. Nothing is posted until someone presses the button.
 *
 * What's been repaid is always read back from the ledger, so voiding or editing an entry is enough to
 * correct it.
 */
export const LOAN_ACCOUNT = "Square Loan", FEE_ACCOUNT = "Square Loan fees";
/** the clean-up script looks for this, so it never records the same repayments again (square-cleanup.ts) */
const NOTE = "Square Loan repayment, kept from card sales";
const DEPOSIT_DAYS = 10;

const within = (tx: Queryable): Db => ({ query: tx.query.bind(tx), transaction: (fn: (t: Queryable) => Promise<unknown>) => fn(tx) }) as unknown as Db;
const noOverride: Override = async () => {};
const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");

export type Repayment = { transactionId: string; txnType: string; date: string; principal: number; fee: number };
export type DepositLine = { lineId: string; account: string; date: string; description: string; filedTo: string | null };
export type Loan = {
  id: string; startDate: string; principal: number; fee: number; accountId: string; fromAccountId: string; fromAccount: string; recordedThrough: string | null;
  principalPaid: number; feePaid: number;
  /** still to repay, fee included */
  owed: number;
  repayments: Repayment[];
  /** the money arriving: in the books as borrowed, found on a statement but not filed that way, or not seen yet */
  deposit: { state: "recorded"; transactionId: string; txnType: string } | { state: "found"; line: DepositLine } | { state: "missing" };
};

export async function listLoans(db: Queryable, companyId: string): Promise<Loan[]> {
  const loans = (await db.query<{ id: string; start_date: string; principal_cents: string; fee_cents: string; account_id: string; from_account_id: string; from_account: string; recorded_through: string | null }>(
    `select l.id, l.start_date::text, l.principal_cents, l.fee_cents, l.account_id, l.from_account_id, a.name as from_account, l.recorded_through::text
       from loans l join accounts a on a.id = l.from_account_id where l.company_id = $1 order by l.start_date, l.created_at`, [companyId])).rows;
  const links = (await db.query<{ loan_id: string; kind: string; id: string; txn_type: string; txn_date: string; principal: string; fee: string }>(
    `select x.loan_id, x.kind, t.id, t.txn_type, t.txn_date::text,
            coalesce(sum(e.debit_cents - e.credit_cents) filter (where e.account_id = l.account_id), 0) as principal,
            coalesce(sum(e.debit_cents - e.credit_cents) filter (where e.account_id = l.fee_account_id), 0) as fee
       from loan_transactions x join loans l on l.id = x.loan_id join transactions t on t.id = x.transaction_id left join ledger_entries e on e.transaction_id = t.id
      where x.company_id = $1 and t.voided_at is null group by x.loan_id, x.kind, t.id order by t.txn_date, t.created_at`, [companyId])).rows;
  const out: Loan[] = [];
  for (const l of loans) {
    const mine = links.filter((x) => x.loan_id === l.id);
    const repayments = mine.filter((x) => x.kind === "repayment").map((x) => ({ transactionId: x.id, txnType: x.txn_type, date: x.txn_date, principal: Number(x.principal), fee: Number(x.fee) }));
    const principal = Number(l.principal_cents), fee = Number(l.fee_cents);
    const principalPaid = repayments.reduce((s, r) => s + r.principal, 0), feePaid = repayments.reduce((s, r) => s + r.fee, 0);
    const dep = mine.find((x) => x.kind === "deposit");
    const line = dep ? null : await findDeposit(db, companyId, l.from_account_id, principal, l.start_date);
    out.push({
      id: l.id, startDate: l.start_date, principal, fee, accountId: l.account_id, fromAccountId: l.from_account_id, fromAccount: l.from_account, recordedThrough: l.recorded_through,
      principalPaid, feePaid, owed: Math.max(0, principal + fee - principalPaid - feePaid), repayments,
      deposit: dep ? { state: "recorded", transactionId: dep.id, txnType: dep.txn_type } : line ? { state: "found", line } : { state: "missing" },
    });
  }
  return out;
}

/** a bank line of the loan's amount around its date, in an account other than Square's own */
async function findDeposit(db: Queryable, companyId: string, fromAccountId: string, cents: number, date: string): Promise<DepositLine | null> {
  const f = (await db.query<{ id: string; account: string; posted_date: string; description: string; status: string; filed_to: string | null }>(
    `select f.id, a.name as account, f.posted_date::text, f.description, f.status,
            (select string_agg(distinct ca.name, ', ') from transaction_lines tl join accounts ca on ca.id = tl.account_id where tl.transaction_id = f.resolved_transaction_id) as filed_to
       from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
      where f.company_id = $1 and b.account_id <> $2 and f.amount_cents = $3 and abs(f.posted_date - $4::date) <= ${DEPOSIT_DAYS}
        and (f.status = 'for_review' or (f.status = 'categorized' and f.description ~* 'loan'))
        and not exists (select 1 from loan_transactions x where x.transaction_id = f.resolved_transaction_id)
      order by (f.description ~* 'loan') desc, abs(f.posted_date - $4::date), f.id limit 1`, [companyId, fromAccountId, cents, date])).rows[0];
  return f ? { lineId: f.id, account: f.account, date: f.posted_date, description: f.description, filedTo: f.status === "categorized" ? f.filed_to : null } : null;
}

/** "Square Loan" deposits that aren't a loan here yet, to start the form from */
export async function loanSuggestions(db: Queryable, companyId: string): Promise<{ lineId: string; date: string; cents: number; account: string }[]> {
  return (await db.query<{ id: string; posted_date: string; amount_cents: string; account: string }>(
    `select f.id, f.posted_date::text, f.amount_cents, a.name as account
       from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
      where f.company_id = $1 and f.amount_cents > 0 and f.status in ('for_review','categorized') and f.description ~* 'square\\s*loan'
        and not exists (select 1 from loans l where l.company_id = $1 and l.principal_cents = f.amount_cents and abs(l.start_date - f.posted_date) <= ${DEPOSIT_DAYS})
      order by f.posted_date desc limit 5`, [companyId])).rows.map((r) => ({ lineId: r.id, date: r.posted_date, cents: Number(r.amount_cents), account: r.account }));
}

// ---------------------------------------------------------------------------------------------
// repayments Square has reported that aren't in the books

type PayoutLine = { id: string; accountId: string; date: string; cents: number };
export type PlannedEntry = { loanId: string; month: string; date: string; principal: number; fee: number; lineIds: string[] };
export type RepaymentPlan = {
  entries: PlannedEntry[];
  /** kept for a loan that isn't here, or more than the loans here owe */
  unplaced: { cents: number; from: string | null; to: string | null };
};

/** how much of a repayment is the amount borrowed. The last one takes exactly what's left, so it ends on zero. */
export function principalShare(cents: number, principalLeft: number, owedLeft: number): number {
  if (owedLeft <= 0) return 0;
  if (cents >= owedLeft) return principalLeft;
  return Math.max(0, Math.min(principalLeft, Math.round((cents * principalLeft) / owedLeft)));
}

/** give each payout's repayment to the oldest loan still owed, one entry per loan and month */
export function planRepayments(loans: Loan[], payouts: PayoutLine[]): RepaymentPlan {
  const state = loans.map((l) => ({ l, pLeft: l.principal - l.principalPaid, fLeft: l.fee - l.feePaid }));
  const entries = new Map<string, PlannedEntry>();
  const unplaced = { cents: 0, from: null as string | null, to: null as string | null };
  const put = (s: (typeof state)[number], p: PayoutLine, principal: number, fee: number) => {
    const key = `${s.l.id} ${p.date.slice(0, 7)}`;
    const e = entries.get(key) ?? { loanId: s.l.id, month: p.date.slice(0, 7), date: p.date, principal: 0, fee: 0, lineIds: [] };
    e.principal += principal; e.fee += fee; e.date = p.date > e.date ? p.date : e.date; e.lineIds.push(p.id);
    entries.set(key, e);
    s.pLeft -= principal; s.fLeft -= fee;
  };
  for (const p of [...payouts].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    const running = state.filter((s) => s.l.fromAccountId === p.accountId && s.l.startDate <= p.date);
    // in the books already, from before the loan was added here
    if (running.some((s) => s.l.recordedThrough && p.date <= s.l.recordedThrough)) continue;
    const open = running.filter((s) => s.pLeft + s.fLeft > 0);
    if (p.cents > 0) {
      if (open.reduce((n, s) => n + s.pLeft + s.fLeft, 0) < p.cents) {
        unplaced.cents += p.cents; unplaced.from ??= p.date; unplaced.to = p.date;
        continue;
      }
      let left = p.cents;
      for (const s of open) {
        if (!left) break;
        const take = Math.min(left, s.pLeft + s.fLeft), principal = principalShare(take, s.pLeft, s.pLeft + s.fLeft);
        put(s, p, principal, take - principal);
        left -= take;
      }
    } else {
      // some given back, because a sale was refunded: off the newest loan that has repaid that much
      const back = -p.cents;
      const s = [...running].reverse().find((x) => x.l.principal + x.l.fee - x.pLeft - x.fLeft >= back);
      if (!s) { unplaced.cents += p.cents; unplaced.from ??= p.date; unplaced.to = p.date; continue; }
      const pPaid = s.l.principal - s.pLeft, paid = pPaid + s.l.fee - s.fLeft;
      const principal = Math.round((back * pPaid) / paid);
      put(s, p, -principal, -(back - principal));
    }
  }
  return { entries: [...entries.values()].filter((e) => e.principal || e.fee), unplaced };
}

async function unrecordedPayouts(db: Queryable, companyId: string): Promise<PayoutLine[]> {
  return (await db.query<{ id: string; account_id: string; posted_date: string; payout_loan_cents: string }>(
    `select f.id, b.account_id, f.posted_date::text, f.payout_loan_cents from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
       left join transactions t on t.id = f.loan_transaction_id
      where f.company_id = $1 and f.external_id like 'square:po:%' and f.status <> 'removed' and coalesce(f.payout_loan_cents, 0) <> 0 and (t.id is null or t.voided_at is not null)
      order by f.posted_date, f.id`, [companyId])).rows.map((r) => ({ id: r.id, accountId: r.account_id, date: r.posted_date, cents: Number(r.payout_loan_cents) }));
}

export type LoansView = {
  loans: Loan[]; plan: RepaymentPlan;
  /** Square payouts whose contents haven't been read yet, so more repayments may turn up */
  unread: number;
  /** the liability account against what these loans still owe of the money borrowed; null when they agree */
  mismatch: { accountId: string; books: number; loans: number } | null;
};

export async function loansView(db: Queryable, companyId: string): Promise<LoansView> {
  const loans = await listLoans(db, companyId);
  const plan = planRepayments(loans, await unrecordedPayouts(db, companyId));
  const unread = (await db.query<{ n: number }>(`select count(*)::int as n from bank_feed_txns where company_id = $1 and external_id like 'square:po:%' and status <> 'removed' and payout_loan_cents is null`, [companyId])).rows[0].n;
  let mismatch: LoansView["mismatch"] = null;
  if (loans.length && loans.every((l) => l.deposit.state === "recorded")) {
    const accountId = loans[0].accountId;
    const books = Number((await db.query<{ n: string }>(`select coalesce(sum(credit_cents - debit_cents), 0) as n from ledger_entries where account_id = $1 and company_id = $2`, [accountId, companyId])).rows[0].n);
    const owed = loans.reduce((s, l) => s + l.principal - l.principalPaid, 0);
    if (books !== owed) mismatch = { accountId, books, loans: owed };
  }
  return { loans, plan, unread, mismatch };
}

// ---------------------------------------------------------------------------------------------
// changes

/** one person at a time, so two clicks can't record the same repayments twice */
async function lockLoans(tx: Queryable, companyId: string) {
  await tx.query(`select id from loans where company_id = $1 order by id for update`, [companyId]);
}

async function ensureAccount(tx: Queryable, companyId: string, name: string, type: string, accountType: "other_current_liability" | "other_expense", detailType: string): Promise<string> {
  const a = (await tx.query<{ id: string; account_type: string; is_active: boolean }>(`select id, account_type, is_active from accounts where company_id = $1 and name = $2 order by is_active desc limit 1`, [companyId, name])).rows[0];
  if (!a) return createAccount(within(tx), companyId, { name, accountType, detailType });
  if (a.account_type !== accountType && !(accountType === "other_current_liability" && a.account_type === "long_term_liability") && !(accountType === "other_expense" && a.account_type === "expense")) {
    throw new UserError(`The account “${name}” in your books isn’t ${type}. Rename it, then try again.`);
  }
  if (!a.is_active) throw new UserError(`The account “${name}” is inactive. Make it active in the chart of accounts, then try again.`);
  return a.id;
}

export const loanInput = z.object({
  principalCents: z.number({ error: "Enter the amount you borrowed" }).int().positive("Enter the amount you borrowed"),
  feeCents: z.number({ error: "Enter Square’s fee" }).int().min(0, "Enter Square’s fee"),
  startDate: isoDate,
  fromAccountId: z.string().uuid("Choose the account Square’s sales go into"),
});

/**
 * Start tracking a loan. What the books already have is kept and counted: the money arriving, if it's
 * in the Square Loan account, and any repayments recorded since (by hand or by the clean-up script).
 */
export async function createLoan(db: Db, companyId: string, raw: z.input<typeof loanInput>, today: string): Promise<string> {
  const input = loanInput.parse(raw);
  if (input.startDate > today) throw new UserError("Enter the day the money arrived", "startDate");
  if (input.feeCents > input.principalCents) throw new UserError("That fee is more than the loan. Enter the fee alone, not the total to repay.", "feeCents");
  return db.transaction(async (tx) => {
    const from = (await tx.query<{ account_type: string }>(`select account_type from accounts where id = $1 and company_id = $2 and is_active`, [input.fromAccountId, companyId])).rows[0];
    if (from?.account_type !== "bank") throw new UserError("Choose the account Square’s sales go into", "fromAccountId");
    // with the Square feed connected, repayments come out of its account: a bank account here would take them out of the bank
    const square = (await tx.query<{ account_id: string }>(
      `select b.account_id from bank_accounts b join bank_connections c on c.id = b.connection_id where c.company_id = $1 and c.provider = 'square'`, [companyId])).rows;
    if (square.length && !square.some((s) => s.account_id === input.fromAccountId)) throw new UserError("Choose your Square account. Square keeps repayments out of card sales before paying out, so they don’t come out of your bank.", "fromAccountId");
    await lockLoans(tx, companyId);
    if ((await tx.query(`select 1 from loans where company_id = $1 and principal_cents = $2 and start_date = $3`, [companyId, input.principalCents, input.startDate])).rows.length) throw new UserError("That loan is already here");
    const liability = await ensureAccount(tx, companyId, LOAN_ACCOUNT, "money you owe", "other_current_liability", "other_current_liabilities");
    const fees = await ensureAccount(tx, companyId, FEE_ACCOUNT, "an expense", "other_expense", "other_miscellaneous_expense");
    const id = (await tx.query<{ id: string }>(
      `insert into loans (company_id, principal_cents, fee_cents, start_date, account_id, fee_account_id, from_account_id, created_by) values ($1,$2,$3,$4,$5,$6,$7,app_auth.uid()) returning id`,
      [companyId, input.principalCents, input.feeCents, input.startDate, liability, fees, input.fromAccountId])).rows[0].id;

    const dep = (await tx.query<{ id: string }>(
      `select t.id from transactions t join ledger_entries e on e.transaction_id = t.id and e.account_id = $2
        where t.company_id = $1 and t.voided_at is null and abs(t.txn_date - $4::date) <= ${DEPOSIT_DAYS} and not exists (select 1 from loan_transactions x where x.transaction_id = t.id)
        group by t.id having sum(e.credit_cents - e.debit_cents) = $3 order by abs(t.txn_date - $4::date), t.id limit 1`, [companyId, liability, input.principalCents, input.startDate])).rows[0];
    if (dep) await link(tx, companyId, id, dep.id, "deposit");
    // repayments since, up to the next loan if there's a newer one here
    const next = (await tx.query<{ d: string | null }>(`select min(start_date)::text as d from loans where company_id = $1 and id <> $2 and start_date > $3`, [companyId, id, input.startDate])).rows[0].d;
    const had = (await tx.query<{ id: string; txn_date: string }>(
      `select t.id, t.txn_date::text from transactions t join ledger_entries e on e.transaction_id = t.id and e.account_id = $2
        where t.company_id = $1 and t.voided_at is null and t.txn_date >= $3::date and ($4::date is null or t.txn_date < $4::date) and not exists (select 1 from loan_transactions x where x.transaction_id = t.id)
        group by t.id having sum(e.debit_cents - e.credit_cents) > 0 order by t.txn_date`, [companyId, liability, input.startDate, next])).rows;
    for (const t of had) await link(tx, companyId, id, t.id, "repayment");
    if (had.length) await tx.query(`update loans set recorded_through = $2 where id = $1`, [id, had.at(-1)!.txn_date]);
    return id;
  });
}

const link = (tx: Queryable, companyId: string, loanId: string, txnId: string, kind: "deposit" | "repayment") =>
  tx.query(`insert into loan_transactions (company_id, loan_id, transaction_id, kind) values ($1,$2,$3,$4)`, [companyId, loanId, txnId, kind]);

async function oneLoan(tx: Queryable, companyId: string, loanId: string): Promise<Loan & { feeAccountId: string }> {
  await lockLoans(tx, companyId);
  const loan = uuid.safeParse(loanId).success ? (await listLoans(tx, companyId)).find((l) => l.id === loanId) : undefined;
  if (!loan) throw new UserError("That loan is no longer here");
  return { ...loan, feeAccountId: (await tx.query<{ fee_account_id: string }>(`select fee_account_id from loans where id = $1`, [loanId])).rows[0].fee_account_id };
}

/** file the bank line where the loan arrived as money borrowed, not income. One filed as something else is filed again. */
export async function recordLoanDeposit(db: Db, companyId: string, loanId: string, override: Override = noOverride): Promise<string> {
  return db.transaction(async (tx) => {
    const loan = await oneLoan(tx, companyId, loanId);
    if (loan.deposit.state === "recorded") throw new UserError("That’s already in your books as borrowed money");
    if (loan.deposit.state === "missing") throw new UserError("The deposit isn’t in Banking yet. Upload the bank’s statement first.");
    const { line } = loan.deposit;
    const f = (await tx.query<{ status: string; resolved_transaction_id: string | null }>(`select status, resolved_transaction_id from bank_feed_txns where id = $1`, [line.lineId])).rows[0];
    let txnId = f.resolved_transaction_id;
    const right = txnId && Number((await tx.query<{ n: string }>(`select coalesce(sum(credit_cents - debit_cents), 0) as n from ledger_entries where transaction_id = $1 and account_id = $2`, [txnId, loan.accountId])).rows[0].n) === loan.principal;
    if (!txnId || !right) {
      if (f.status === "categorized") await undoLine(within(tx), companyId, line.lineId, override);
      txnId = await addFromFeed(within(tx), companyId, line.lineId, { memo: "Square Loan received", splits: [{ accountId: loan.accountId, amountCents: loan.principal }] }, override);
    }
    await link(tx, companyId, loanId, txnId, "deposit");
    return txnId;
  });
}

async function post(tx: Queryable, companyId: string, loan: { id: string; accountId: string; feeAccountId: string; fromAccountId: string }, e: { date: string; principal: number; fee: number; memo: string }, override: Override): Promise<string> {
  const side = (accountId: string, cents: number, description: string) => ({ accountId, debitCents: Math.max(cents, 0), creditCents: Math.max(-cents, 0), description });
  const id = await createJournalEntry(within(tx), companyId, {
    txnDate: e.date, memo: e.memo,
    lines: [side(loan.accountId, e.principal, "Square Loan repaid"), side(loan.feeAccountId, e.fee, "Square Loan fee"), side(loan.fromAccountId, -(e.principal + e.fee), "Kept by Square from card sales")].filter((l) => l.debitCents || l.creditCents),
  }, override);
  await link(tx, companyId, loan.id, id, "repayment");
  return id;
}

/** record every repayment Square has reported that isn't in the books: one entry per loan and month */
export async function recordRepayments(db: Db, companyId: string, override: Override = noOverride): Promise<{ entries: number; cents: number }> {
  return db.transaction(async (tx) => {
    await lockLoans(tx, companyId);
    const loans = await listLoans(tx, companyId);
    const { entries } = planRepayments(loans, await unrecordedPayouts(tx, companyId));
    if (!entries.length) throw new UserError("There are no new repayments to record");
    const feeAccounts = new Map((await tx.query<{ id: string; fee_account_id: string }>(`select id, fee_account_id from loans where company_id = $1`, [companyId])).rows.map((r) => [r.id, r.fee_account_id]));
    let cents = 0;
    for (const e of entries) {
      const loan = loans.find((l) => l.id === e.loanId)!;
      const id = await post(tx, companyId, { ...loan, feeAccountId: feeAccounts.get(loan.id)! }, { ...e, memo: `${NOTE}, ${e.month}` }, override);
      await tx.query(`update bank_feed_txns set loan_transaction_id = $2 where company_id = $1 and id = any($3::uuid[])`, [companyId, id, e.lineIds]);
      cents += e.principal + e.fee;
    }
    return { entries: entries.length, cents };
  });
}

export const owedInput = z.object({ owedCents: z.number({ error: "Enter what Square says is left" }).int().min(0, "Enter what Square says is left"), date: isoDate });

/**
 * Make the books agree with the balance Square shows: the difference is repaid (or given back) as of
 * that day. For when Square doesn't list repayments, or after they were recorded some other way.
 */
export async function setLoanOwed(db: Db, companyId: string, loanId: string, raw: z.input<typeof owedInput>, today: string, override: Override = noOverride): Promise<string> {
  const input = owedInput.parse(raw);
  if (input.date > today) throw new UserError("Choose today or an earlier day", "date");
  return db.transaction(async (tx) => {
    const loan = await oneLoan(tx, companyId, loanId);
    if (input.date < loan.startDate) throw new UserError("That’s before the loan started", "date");
    const last = loan.repayments.at(-1)?.date;
    if (last && input.date < last) throw new UserError(`Repayments are already recorded up to ${last}. Choose that day or later.`, "date");
    if (input.owedCents > loan.principal + loan.fee) throw new UserError("That’s more than the loan and its fee", "owedCents");
    const diff = loan.owed - input.owedCents;
    if (!diff) throw new UserError("Your books already say that", "owedCents");
    const paid = loan.principalPaid + loan.feePaid;
    const principal = diff > 0 ? principalShare(diff, loan.principal - loan.principalPaid, loan.owed) : -Math.round((-diff * loan.principalPaid) / paid);
    const id = await post(tx, companyId, loan, { date: input.date, principal, fee: diff - principal, memo: `${NOTE}, to match what Square says is left` }, override);
    // Square's number already counts every repayment up to that day
    await tx.query(`update loans set recorded_through = greatest(recorded_through, $2::date) where id = $1`, [loanId, input.date]);
    return id;
  });
}

/** stop tracking a loan. Its entries stay in the books; adding it again picks them up. */
export async function deleteLoan(db: Db, companyId: string, loanId: string) {
  const r = await db.query(`delete from loans where id = $1 and company_id = $2 returning 1`, [loanId, companyId]);
  if (!r.rows.length) throw new UserError("That loan is no longer here");
}
