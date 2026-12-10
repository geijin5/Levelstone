import type { Db, Queryable } from "@/lib/db/core";
import { createAccount, createJournalEntry, closingOverride, updateAccount, type Override } from "@/lib/services/accounting";
import { systemAccountId } from "@/lib/services/company";
import { parseAmount, parseCsv, parseDate } from "@/lib/banking/parse";
import { readBytes } from "@/lib/storage/files";
import { acceptSuggestions, addFromFeed, matchFromFeed, PAYOUT_BATCH, restoreLines, saveRule, suggestLines, undoLine } from "@/lib/services/banking";
import { findDuplicates, findTransferPairs, moveLines, recordTransfers, removeDuplicates } from "@/lib/services/bank-cleanup";

/**
 * One-off clean-up for books where another account's statement was uploaded into the account a feed
 * fills (two Square statements and the Square feed, all in "Square"). In this order, because each
 * step needs the one before it:
 *
 *  1. make the other account (Square Checking) if it isn't there
 *  2. move that statement's lines into it
 *  3. remove the near-certain duplicates in both accounts: payout batches the feed already has sale by
 *     sale, and same-amount, close-date, similar-text copies. Weaker matches are left alone.
 *  4. record money moving between the two as transfers (pairs described as a transfer or payout)
 *  5. file each moved line the way it was filed before, so earlier categorizing isn't lost; lines
 *     that were matched, or that can't be filed the same way, wait in For review
 *  6. optionally (payoutsFrom), record Square payouts ("6 Activities") in every other account as
 *     transfers from the account the Square feed fills, since the feed already counts those sales
 *
 * Renames (renames) happen first; restoreExcluded brings the file's excluded lines along (payout
 * batches an earlier run excluded as duplicates, which become transfers in step 6).
 *
 * Everything runs in one database transaction as the company's admin. A dry run does it all, reports,
 * and rolls back, so the report is exactly what --apply will do.
 */

export type CleanupOptions = {
  companyName?: string | null;
  /** the account the feed fills, where everything was uploaded */
  account: string;
  /** the statement file that belongs in another account */
  moveFile: string;
  /** the account it belongs in; made as a bank account if missing */
  to: string;
  apply: boolean;
  closingPassword?: string | null;
  /** accounts to rename first: "Square Checking" → "Food Truck" */
  renames?: { from: string; to: string }[];
  /** move the file's excluded lines too, back in For review */
  restoreExcluded?: boolean;
  /** the account the Square feed fills: payouts in every other account become transfers from it */
  payoutsFrom?: string | null;
};

class DryRun extends Error {}

type Ctx = { tx: Queryable; db: Pick<Db, "transaction">; co: { id: string; name: string }; override: Override; log: (line: string) => void;
  acct: (name: string) => Promise<{ id: string; account_type: string } | undefined> };

/**
 * Run some changes to one business's books as its admin, in one transaction, then report what each
 * account's total did. A dry run rolls everything back after the report.
 */
async function inBooks(base: Db, opts: { companyName?: string | null; apply: boolean; closingPassword?: string | null }, log: (line: string) => void, steps: (c: Ctx) => Promise<void>): Promise<{ applied: boolean }> {
  const cos = (await base.query<{ id: string; name: string }>(`select id, name from companies where ($1::text is null or name = $1) order by created_at`, [opts.companyName ?? null])).rows;
  if (cos.length !== 1) throw new Error(cos.length ? `There are ${cos.length} businesses on this server: name one with --company "<name>" (${cos.map((c) => c.name).join(", ")})` : "No business with that name");
  const co = cos[0];
  const admin = (await base.query<{ user_id: string }>(`select user_id from company_members where company_id = $1 and role = 'admin' and status = 'active' order by created_at limit 1`, [co.id])).rows[0];
  if (!admin) throw new Error("That business has no active admin to make the changes as");
  const override: Override = await closingOverride(base, co.id, opts.closingPassword);
  try {
    await base.transaction(async (tx) => {
      await tx.query(`select set_config('role', 'authenticated', true), set_config('app.user_id', $1, true)`, [admin.user_id]);
      const acct = async (name: string) => (await tx.query<{ id: string; account_type: string }>(`select id, account_type from accounts where company_id = $1 and name = $2 and is_active`, [co.id, name])).rows[0];
      const totals = async () => new Map((await tx.query<{ name: string; account_type: string; n: number }>(
        `select a.name, a.account_type, coalesce(sum(l.debit_cents - l.credit_cents), 0)::bigint as n from accounts a left join ledger_entries l on l.account_id = a.id
          where a.company_id = $1 group by a.id`, [co.id])).rows.map((r) => [r.name, { type: r.account_type, n: Number(r.n) }]));
      const before = await totals();
      log(`${opts.apply ? "APPLYING" : "DRY RUN (nothing is saved)"} for ${co.name}`);
      await steps({ tx, db: within(tx), co, override, log, acct });

      // what it did to the books: each account's balance got bigger or smaller (owner draws grow with
      // debits and owner investment with credits, so the size of the balance is what reads right)
      const after = await totals();
      const changes = [...after].map(([name, a]) => ({ name, d: Math.abs(a.n) - Math.abs(before.get(name)?.n ?? 0) })).filter((c) => c.d !== 0);
      log("");
      log("Change to each account's total:");
      for (const c of changes.sort((x, y) => x.name.localeCompare(y.name))) log(`   ${c.name.padEnd(32)} ${(c.d > 0 ? "up " : "down ") + money(Math.abs(c.d))}`);
      const profit = (m: typeof after) => [...m.values()].reduce((s, a) => s + (["income", "other_income", "expense", "other_expense", "cost_of_goods_sold"].includes(a.type) ? -a.n : 0), 0);
      const dp = profit(after) - profit(before);
      log(`   ${"Net profit, all time".padEnd(32)} ${dp === 0 ? "no change" : (dp > 0 ? "up " : "down ") + money(Math.abs(dp))}`);
      const review = (await tx.query<{ name: string; n: number }>(
        `select a.name, count(*)::int n from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
          where f.company_id = $1 and f.status = 'for_review' group by a.name order by a.name`, [co.id])).rows;
      log(`For review afterwards: ${review.map((r) => `${r.name} ${r.n}`).join(", ") || "nothing"}`);
      if (!opts.apply) throw new DryRun();
    });
  } catch (e) {
    if (e instanceof DryRun) {
      log("");
      log("Dry run: everything above was rolled back. Run again with --apply to make these changes.");
      return { applied: false };
    }
    throw e;
  }
  log("");
  log("Done. The changes are saved.");
  return { applied: true };
}
const within = (tx: Queryable): Pick<Db, "transaction"> => ({ transaction: (fn) => fn(tx) });
const money = (c: number) => `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Filing = { contactId: string | null; splits: { accountId: string; amountCents: number; description: string | null }[] };

export function runCleanup(base: Db, opts: CleanupOptions, log: (line: string) => void = console.log): Promise<{ applied: boolean }> {
  return inBooks(base, opts, log, async (ctx) => {
    const { tx, db, co, override, acct } = ctx;
    for (const r of opts.renames ?? []) {
      const a = (await tx.query<{ id: string; name: string; number: string | null; account_type: string; detail_type: string; parent_id: string | null; description: string | null }>(
        `select id, name, number, account_type, detail_type, parent_id, description from accounts where company_id = $1 and name = $2`, [co.id, r.from])).rows[0];
      if (!a) {
        if (await acct(r.to)) { log(`0. "${r.to}" already has that name`); continue; }
        throw new Error(`There's no account named "${r.from}" to rename`);
      }
      await updateAccount(db, co.id, a.id, { name: r.to, number: a.number ?? undefined, accountType: a.account_type as never, detailType: a.detail_type, parentId: a.parent_id, description: a.description ?? undefined });
      log(`0. Renamed "${r.from}" to "${r.to}"`);
    }
    const from = await acct(opts.account);
    if (!from) throw new Error(`There's no account named "${opts.account}"`);
    let to = await acct(opts.to);
    if (!to) {
      const id = await createAccount(db, co.id, { name: opts.to, accountType: "bank", detailType: "checking" }, override);
      to = { id, account_type: "bank" };
      log(`1. Made a bank account "${opts.to}"`);
    } else log(`1. "${opts.to}" already exists`);

    // 2. move, remembering how each line was filed
    const jobs = (await tx.query<{ id: string }>(
      `select distinct j.id from import_jobs j join bank_feed_txns f on f.import_job_id = j.id join bank_accounts b on b.id = f.bank_account_id
        where j.company_id = $1 and j.file_name = $2 and b.account_id = $3`, [co.id, opts.moveFile, from.id])).rows;
    if (jobs.length !== 1) throw new Error(jobs.length ? `"${opts.moveFile}" was uploaded ${jobs.length} times into ${opts.account}; this script expects one` : `No file named "${opts.moveFile}" has lines in ${opts.account}`);
    if (opts.restoreExcluded) {
      const ex = (await tx.query<{ id: string }>(`select id from bank_feed_txns where import_job_id = $1 and status = 'excluded'`, [jobs[0].id])).rows.map((r) => r.id);
      if (ex.length) log(`2. Brought back ${await restoreLines(tx, co.id, ex)} excluded lines of ${opts.moveFile} to move with the rest`);
    }
    const filed = new Map<string, Filing>();
    const prev = await tx.query<{ id: string; contact_id: string | null; account_id: string; amount_cents: number; description: string | null }>(
      `select f.id, t.contact_id, tl.account_id, tl.amount_cents, tl.description
         from bank_feed_txns f join transactions t on t.id = f.resolved_transaction_id join transaction_lines tl on tl.transaction_id = t.id
        where f.import_job_id = $1 and f.status = 'categorized' and f.resolution = 'added' and t.txn_type in ('expense','deposit','cc_charge','cc_credit')
          and tl.line_kind = 'category' and tl.account_id is not null
        order by f.id, tl.line_no`, [jobs[0].id]);
    for (const p of prev.rows) {
      const f = filed.get(p.id) ?? { contactId: p.contact_id, splits: [] };
      f.splits.push({ accountId: p.account_id, amountCents: Math.abs(Number(p.amount_cents)), description: p.description });
      filed.set(p.id, f);
    }
    const moved = await moveLines(db, co.id, { fromAccountId: from.id, toAccountId: to.id, importJobId: jobs[0].id }, override);
    log(`2. Moved ${moved.moved} lines of ${opts.moveFile} from ${opts.account} to ${opts.to}${moved.alreadyThere ? ` (${moved.alreadyThere} were already there and were excluded)` : ""}`);

    // 3. duplicates
    for (const [name, id] of [[opts.account, from.id], [opts.to, to.id]] as const) {
      const d = await findDuplicates(tx, co.id, id);
      const ids = [...d.batches.map((l) => l.id), ...d.likely.map((p) => p.remove.id)];
      if (!ids.length) { log(`3. ${name}: no duplicates`); continue; }
      const sum = (ls: { amount_cents: number }[]) => money(ls.reduce((s, l) => s + l.amount_cents, 0));
      const r = await removeDuplicates(db, co.id, ids, override);
      log(`3. ${name}: removed ${r.removed} duplicates: ${d.batches.length} Square payout batches (${sum(d.batches)}) and ${d.likely.length} copies of another line (${sum(d.likely.map((p) => p.remove))})${r.reopened ? `; ${r.reopened} lines that shared a transaction with them went back to For review` : ""}`);
      for (const p of d.likely) log(`     removed ${p.remove.posted_date} ${money(p.remove.amount_cents)} "${p.remove.description}" (${p.remove.source}), kept "${p.keep.description}" (${p.keep.source})`);
      if (d.weaker.length) log(`   ${name}: ${d.weaker.length} weaker same-amount matches left for you on Banking → Clean up`);
    }

    // 4. transfers between these accounts and any other, where the text says so. Payout batches
    // aren't paired here: they're duplicates (step 3) or transfers from the feed's account (step 6).
    for (const [name, id] of [[opts.account, from.id], [opts.to, to.id]] as const) {
      const pairs = (await findTransferPairs(tx, co.id, id)).filter((p) => p.looksLikeTransfer && !PAYOUT_BATCH.test(p.line.description.trim()) && !PAYOUT_BATCH.test(p.other.description.trim()));
      if (!pairs.length) { log(`4. ${name}: no transfers to record`); continue; }
      await recordTransfers(db, co.id, pairs.map((p) => ({ lineId: p.line.id, otherLineId: p.other.id })), override);
      const byAcct = new Map<string, number>();
      for (const p of pairs) byAcct.set(p.other.account_name, (byAcct.get(p.other.account_name) ?? 0) + 1);
      log(`4. ${name}: recorded ${pairs.length} transfers: ${[...byAcct].map(([a, n]) => `${n} with ${a}`).join(", ")}`);
    }

    // 5. file the moved lines the way they were, where that still works
    const waiting = (await tx.query<{ id: string; amount_cents: number }>(`select id, amount_cents from bank_feed_txns where import_job_id = $1 and status = 'for_review'`, [jobs[0].id])).rows;
    let refiled = 0;
    const left: string[] = [];
    for (const w of waiting) {
      const f = filed.get(w.id);
      if (!f || f.splits.reduce((s, x) => s + x.amountCents, 0) !== Math.abs(Number(w.amount_cents))) { left.push(w.id); continue; }
      await tx.query("savepoint refile");
      try {
        await addFromFeed(db, co.id, w.id, f, override);
        await tx.query("release savepoint refile");
        refiled++;
      } catch {
        await tx.query("rollback to savepoint refile");
        left.push(w.id);
      }
    }
    log(`5. Filed ${refiled} moved lines the way they were filed before; ${left.length} wait in For review in ${opts.to}${opts.payoutsFrom && left.length ? " (payouts among them are filed in step 6)" : ""}`);

    // 6. Square payouts into every other account become transfers from the feed's account
    if (opts.payoutsFrom) {
      const feedAcct = await acct(opts.payoutsFrom);
      if (!feedAcct) throw new Error(`There's no account named "${opts.payoutsFrom}"`);
      const into = (await tx.query<{ id: string; name: string }>(
        `select distinct a.id, a.name from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
          where f.company_id = $1 and a.id <> $2 and f.status in ('for_review','categorized') and f.amount_cents > 0 and f.description ~* '^\\d+ activit(y|ies)$' order by a.name`,
        [co.id, feedAcct.id])).rows;
      for (const a of into) {
        const r = await payoutsToTransfers(ctx, a, { id: feedAcct.id, name: opts.payoutsFrom });
        log(`6. ${a.name}: ${r.found} Square payouts; recorded ${r.done} as transfers from ${opts.payoutsFrom} (${money(r.cents)})${r.found - r.done ? `, ${r.found - r.done} already were` : ""}`);
      }
      if (!into.length) log("6. No Square payouts outside the feed's account");
    }
    const waitingAfter = (await tx.query<{ n: number }>(`select count(*)::int n from bank_feed_txns where import_job_id = $1 and status = 'for_review'`, [jobs[0].id])).rows[0].n;
    if (waitingAfter) log(`   ${waitingAfter} lines of ${opts.moveFile} wait in For review in ${opts.to}`);
  });
}

/** each Square payout into `into` becomes a transfer from `from` (what it was filed as is taken out first) */
async function payoutsToTransfers({ tx, db, co, override }: Ctx, into: { id: string; name: string }, from: { id: string; name: string }) {
  const lines = (await tx.query<{ id: string; amount_cents: number; status: string; txn_type: string | null; to_acct: string | null }>(
    `select f.id, f.amount_cents, f.status, t.txn_type, case when t.txn_type = 'transfer' then coalesce(nullif(t.account_id, b.account_id), t.to_account_id) end as to_acct
       from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id left join transactions t on t.id = f.resolved_transaction_id
      where f.company_id = $1 and b.account_id = $2 and f.status in ('for_review','categorized') and f.amount_cents > 0 and f.description ~* '^\\d+ activit(y|ies)$'
      order by f.posted_date`, [co.id, into.id])).rows.map((l) => ({ ...l, amount_cents: Number(l.amount_cents) }));
  const todo = lines.filter((l) => !(l.txn_type === "transfer" && l.to_acct === from.id));
  for (const l of todo) {
    if (l.status === "categorized") await undoLine(db, co.id, l.id, override);
    await addFromFeed(db, co.id, l.id, { splits: [{ accountId: from.id, amountCents: l.amount_cents }] }, override);
  }
  return { found: lines.length, done: todo.length, cents: todo.reduce((s, l) => s + l.amount_cents, 0) };
}

/**
 * Square sales paid straight into another account (Square Checking) show on its statement as "6
 * Activities". The Square feed already counts each of those sales in the Square account, so filed as
 * sales they count twice. Each becomes a transfer from Square into that account instead.
 */
export function runPayoutTransfers(base: Db, opts: { companyName?: string | null; payoutsIn: string; from: string; apply: boolean; closingPassword?: string | null }, log: (line: string) => void = console.log): Promise<{ applied: boolean }> {
  return inBooks(base, opts, log, async (ctx) => {
    const into = await ctx.acct(opts.payoutsIn), from = await ctx.acct(opts.from);
    if (!into) throw new Error(`There's no account named "${opts.payoutsIn}"`);
    if (!from || !["bank", "credit_card"].includes(from.account_type)) throw new Error(`There's no bank account named "${opts.from}"`);
    const r = await payoutsToTransfers(ctx, { id: into.id, name: opts.payoutsIn }, { id: from.id, name: opts.from });
    log(`Found ${r.found} Square payouts into ${opts.payoutsIn}; ${r.found - r.done} are already transfers from ${opts.from}`);
    log(`Recorded ${r.done} of them as transfers from ${opts.from} (${money(r.cents)})`);
  });
}

/** a statement's rows with the bank's running balance: date, amount and balance after it, oldest first */
export function statementBalances(text: string): { date: string; cents: number; balance: number }[] {
  const rows = parseCsv(text);
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const di = head.indexOf("date"), ai = head.indexOf("amount"), bi = head.indexOf("balance");
  if (di < 0 || ai < 0 || bi < 0) throw new Error("That statement has no Date, Amount and Balance columns, so its balances can't be read");
  const out = rows.slice(1).map((r) => ({ date: parseDate(r[di] ?? "", "MDY"), cents: parseAmount(r[ai] ?? ""), balance: parseAmount(r[bi] ?? "") }))
    .filter((r): r is { date: string; cents: number; balance: number } => !!r.date && r.cents != null && r.balance != null);
  if (!out.length) throw new Error("No rows with a balance could be read from that statement");
  // banks list newest first or oldest first; within a day the file's own order is the bank's
  return out[0].date > out[out.length - 1].date ? out.reverse() : out;
}

/**
 * Make an account's balance in the books match its statement:
 *  - lines excluded as "possible duplicates" of an earlier upload of the same statement are real (that
 *    upload's copies were skipped exactly); they're restored and filed by their suggestions
 *  - the balance before the statement's first line (its first running balance less that line) is
 *    posted as an opening balance against Opening balance equity, dated the day before
 * Then it reports the books against the statement's last balance.
 */
export function runBalanceFix(base: Db, opts: { companyName?: string | null; account: string; file: string; apply: boolean; closingPassword?: string | null }, log: (line: string) => void = console.log): Promise<{ applied: boolean }> {
  return inBooks(base, opts, log, async ({ tx, db, co, override, acct }) => {
    const a = await acct(opts.account);
    if (!a || a.account_type !== "bank") throw new Error(`There's no bank account named "${opts.account}"`);
    const job = (await tx.query<{ storage_path: string }>(
      `select j.storage_path from import_jobs j where j.company_id = $1 and j.file_name = $2
          and exists (select 1 from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id where f.import_job_id = j.id and b.account_id = $3)
        order by j.created_at desc limit 1`, [co.id, opts.file, a.id])).rows[0];
    if (!job) throw new Error(`No file named "${opts.file}" has lines in ${opts.account}`);
    const rows = statementBalances((await readBytes(job.storage_path)).toString("utf8"));
    const first = rows[0], last = rows[rows.length - 1];
    const opening = first.balance - first.cents;

    // 1. wrongly excluded copies
    const wrong = (await tx.query<{ id: string }>(
      `select f.id from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
         join import_jobs j on j.id = f.import_job_id
         join bank_feed_txns o on o.id::text = f.suggestion->>'lineId' join import_jobs oj on oj.id = o.import_job_id
        where f.company_id = $1 and b.account_id = $2 and f.status = 'excluded' and f.suggestion->>'kind' = 'duplicate' and oj.file_name = j.file_name`,
      [co.id, a.id])).rows.map((r) => r.id);
    if (wrong.length) {
      await restoreLines(tx, co.id, wrong);
      await suggestLines(tx, co.id, wrong);
      const r = await acceptSuggestions(db, co.id, wrong, override);
      log(`1. Restored ${wrong.length} lines excluded as duplicates of an earlier upload of ${opts.file}; filed ${r.done} by their suggestions${r.done < wrong.length ? `, ${wrong.length - r.done} wait in For review` : ""}`);
    } else log("1. No lines were wrongly excluded");

    // 2. the opening balance, once
    const marker = `Opening balance, from ${opts.file}`;
    const had = (await tx.query(`select 1 from transactions where company_id = $1 and txn_type = 'journal_entry' and voided_at is null and private_note = $2`, [co.id, marker])).rows.length;
    const date = new Date(Date.parse(`${first.date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    if (had) log(`2. The opening balance from ${opts.file} is already in the books`);
    else if (opening === 0) log(`2. ${opts.file} starts from $0.00: no opening balance needed`);
    else {
      const obe = await systemAccountId(tx, co.id, "opening_balance_equity");
      await createJournalEntry(db, co.id, { txnDate: date, memo: marker, lines: [
        { accountId: a.id, debitCents: Math.max(opening, 0), creditCents: Math.max(-opening, 0), description: marker },
        { accountId: obe, debitCents: Math.max(-opening, 0), creditCents: Math.max(opening, 0), description: marker },
      ] }, override);
      log(`2. Entered an opening balance of ${money(opening)} on ${date} (the balance before ${opts.file}'s first line on ${first.date})`);
    }

    // 3. does it match now?
    const books = Number((await tx.query<{ n: number }>(`select coalesce(sum(debit_cents - credit_cents), 0)::bigint n from ledger_entries where account_id = $1`, [a.id])).rows[0].n);
    const waiting = (await tx.query<{ n: number; c: number }>(
      `select count(*)::int n, coalesce(sum(f.amount_cents), 0)::bigint c from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id where b.account_id = $1 and f.status = 'for_review'`, [a.id])).rows[0];
    const diff = books - last.balance;
    log(`3. ${opts.account} in the books: ${money(books)}. The statement's last balance (${last.date}): ${money(last.balance)}. ${diff === 0 ? "They match." : `Off by ${money(diff)}${Number(waiting.n) ? `; ${waiting.n} lines (${money(Number(waiting.c))}) still wait in For review` : ""}.`}`);
  });
}

/**
 * Square Loans. The loan arrives as a deposit ("Square Loan") into a location's bank account, and Square
 * repays it by keeping part of each day's card sales before paying out, so the repayments never show
 * on a statement: they're the sales that stay in the Square feed's account. So:
 *  - each loan deposit is filed to a "Square Loan" liability (borrowed, not income)
 *  - from the month of the first loan, what stayed in the feed's account each month is a repayment:
 *    paying down the loan, with anything repaid beyond what was borrowed as the loan's fee, spread
 *    across the payments in proportion (Square's fee is fixed and repaid along with the loan)
 * First, a customer payment recorded into the feed's account (an invoice paid by card through Square)
 * is the same money as the feed's sale for it: the sale is matched to the payment rather than counted
 * again. Anything else in the feed's account that isn't the feed or a payout is listed, and left out
 * of the repayments, not guessed at.
 */
export function runSquareLoans(base: Db, opts: { companyName?: string | null; feed: string; apply: boolean; closingPassword?: string | null }, log: (line: string) => void = console.log): Promise<{ applied: boolean }> {
  return inBooks(base, opts, log, async ({ tx, db, co, override, acct }) => {
    const feed = await acct(opts.feed);
    if (!feed) throw new Error(`There's no account named "${opts.feed}"`);
    const ensure = async (name: string, accountType: string, detailType: string) =>
      (await acct(name))?.id ?? (log(`   Made an account "${name}"`), await createAccount(db, co.id, { name, accountType: accountType as never, detailType }, override));

    // 1. the loans
    const loans = (await tx.query<{ id: string; account: string; posted_date: string; amount_cents: number; status: string; filed_to: string | null }>(
      `select f.id, a.name as account, f.posted_date::text as posted_date, f.amount_cents, f.status,
              (select string_agg(ca.name, ', ') from transaction_lines tl join accounts ca on ca.id = tl.account_id where tl.transaction_id = f.resolved_transaction_id) as filed_to
         from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
        where f.company_id = $1 and b.account_id <> $2 and f.amount_cents > 0 and f.description ~* 'square\\s*loan' and f.status in ('for_review','categorized')
        order by f.posted_date`, [co.id, feed.id])).rows.map((l) => ({ ...l, amount_cents: Number(l.amount_cents) }));
    if (!loans.length) throw new Error('No "Square Loan" deposits found in any account');
    const loanAcct = await ensure("Square Loan", "other_current_liability", "other_current_liabilities");
    const borrowed = loans.reduce((s, l) => s + l.amount_cents, 0);
    for (const l of loans) {
      if (l.filed_to === "Square Loan") { log(`1. ${l.posted_date} ${money(l.amount_cents)} into ${l.account}: already filed to Square Loan`); continue; }
      if (l.status === "categorized") await undoLine(db, co.id, l.id, override);
      await addFromFeed(db, co.id, l.id, { memo: "Square Loan received", splits: [{ accountId: loanAcct, amountCents: l.amount_cents }] }, override);
      log(`1. ${l.posted_date} ${money(l.amount_cents)} into ${l.account}: was ${l.filed_to ?? "waiting for review"}, now borrowed money (Square Loan)`);
    }

    // 2. repayments: what stayed in the feed's account each month, from the first loan's month
    const marker = "Square Loan repayment, kept from card sales";
    /** money in the feed's account that isn't a feed line, a payout, or a repayment entry */
    const others = async () => (await tx.query<{ id: string; txn_date: string; txn_type: string; n: number; note: string | null }>(
      `select t.id, t.txn_date::text as txn_date, t.txn_type, sum(l.debit_cents - l.credit_cents)::bigint as n, t.private_note as note
         from ledger_entries l join transactions t on t.id = l.transaction_id
        where l.account_id = $1 and coalesce(t.private_note, '') not like $2
          and not exists (select 1 from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id where f.resolved_transaction_id = t.id and b.account_id = $1)
          and not exists (select 1 from bank_feed_txns f where f.resolved_transaction_id = t.id and f.description ~* '^[0-9]+ activit')
        group by t.id order by t.txn_date`, [feed.id, `${marker}%`])).rows.map((o) => ({ ...o, n: Number(o.n) }));

    // 1b. customer payments into the feed's account that the feed also has as a sale
    for (const o of await others()) {
      if (!["payment", "sales_receipt", "deposit"].includes(o.txn_type) || o.n <= 0) continue;
      const sale = (await tx.query<{ id: string; status: string; posted_date: string }>(
        `select f.id, f.status, f.posted_date::text as posted_date from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
          where b.account_id = $1 and f.external_id like 'square:pay:%' and f.amount_cents = $2 and abs(f.posted_date - $3::date) <= 3
            and (f.status = 'for_review' or (f.status = 'categorized' and f.resolution = 'added'))
          order by abs(f.posted_date - $3::date), f.posted_date limit 1`, [feed.id, o.n, o.txn_date])).rows[0];
      if (!sale) continue;
      if (sale.status === "categorized") await undoLine(db, co.id, sale.id, override);
      await matchFromFeed(db, co.id, sale.id, { transactionIds: [o.id] }, override);
      log(`1. The ${o.txn_date} customer ${o.txn_type.replace("_", " ")} of ${money(o.n)} into ${opts.feed} is the feed's ${sale.posted_date} sale: matched them, so it's counted once`);
    }
    const unexplained = await others();
    const skip = unexplained.map((o) => o.id);
    const done = (await tx.query<{ n: number }>(`select count(*)::int n from transactions where company_id = $1 and txn_type = 'journal_entry' and voided_at is null and private_note like $2`, [co.id, `${marker}%`])).rows[0].n;
    const months = (await tx.query<{ mon: string; last: string; kept: number }>(
      `select to_char(l.txn_date, 'YYYY-MM') as mon, max(l.txn_date)::text as last, sum(l.debit_cents - l.credit_cents)::bigint as kept
         from ledger_entries l join transactions t on t.id = l.transaction_id
        where l.account_id = $1 and coalesce(t.private_note, '') not like $2 and not t.id = any($3::uuid[])
        group by 1 order by 1`, [feed.id, `${marker}%`, skip])).rows.map((m) => ({ ...m, kept: Number(m.kept) }));
    const from = loans[0].posted_date.slice(0, 7);
    const before = months.filter((m) => m.mon < from).reduce((s, m) => s + m.kept, 0);
    const paying = months.filter((m) => m.mon >= from && m.kept > 0);
    const repaid = paying.reduce((s, m) => s + m.kept, 0);
    if (done) log(`2. The repayments are already in the books (${done} entries)`);
    else if (!repaid) log("2. Nothing stayed in the Square account after the first loan: no repayments to record");
    else {
      const principal = Math.min(borrowed, repaid);
      const feeAcct = repaid > borrowed ? await ensure("Square Loan fees", "other_expense", "other_miscellaneous_expense") : null;
      let left = principal;
      for (const [i, m] of paying.entries()) {
        const p = i === paying.length - 1 ? left : Math.min(left, Math.round((m.kept * principal) / repaid));
        left -= p;
        const fee = m.kept - p;
        const lines = [{ accountId: loanAcct, debitCents: p, creditCents: 0, description: "Square Loan repaid" }];
        if (fee) lines.push({ accountId: feeAcct!, debitCents: fee, creditCents: 0, description: "Square Loan fee" });
        lines.push({ accountId: feed.id, debitCents: 0, creditCents: m.kept, description: "Kept by Square from card sales" });
        await createJournalEntry(db, co.id, { txnDate: m.last, memo: `${marker}, ${m.mon}`, lines: lines.filter((l) => l.debitCents || l.creditCents) }, override);
      }
      const fee = repaid - principal;
      log(`2. Recorded ${paying.length} monthly repayments (${from} to ${paying[paying.length - 1].mon}): ${money(repaid)} kept from sales = ${money(principal)} of loan repaid${fee ? ` + ${money(fee)} fee (${((fee / borrowed) * 100).toFixed(1)}% of ${money(borrowed)} borrowed)` : ""}`);
      if (repaid < borrowed) log(`   ${money(borrowed - repaid)} of the loans is still owed`);
      const pct = fee / borrowed;
      if (pct > 0.25) log(`   CHECK: a ${(pct * 100).toFixed(1)}% fee is high for a Square Loan (usually 10-16%). Something other than repayments may be staying in Square.`);
    }

    // 3. what's left in the feed's account, and anything there that isn't the feed or a payout
    const bal = Number((await tx.query<{ n: number }>(`select coalesce(sum(debit_cents - credit_cents), 0)::bigint n from ledger_entries where account_id = $1`, [feed.id])).rows[0].n);
    log(`3. ${opts.feed} in the books now: ${money(bal)}${before ? ` (${money(before)} of it stayed before the first loan, ${from})` : ""}`);
    for (const o of unexplained) log(`   Not from the feed or a payout, left out of the repayments: ${o.txn_date} ${o.txn_type} ${money(o.n)}${o.note ? ` "${o.note.slice(0, 60)}"` : ""}`);
  });
}

/**
 * Re-file money coming into an account whose description contains some text (say "Venmo": the owner
 * moving their own money in) to another account (Owner investment), and save a rule so new lines
 * like it are suggested the same way. Only lines filed as a new transaction are re-filed: ones
 * matched to an existing payment or recorded as a transfer are left as they are, and listed.
 */
export function runRefile(base: Db, opts: { companyName?: string | null; account: string; matching: string; to: string; apply: boolean; closingPassword?: string | null }, log: (line: string) => void = console.log): Promise<{ applied: boolean }> {
  return inBooks(base, opts, log, async ({ tx, db, co, override, acct }) => {
    const from = await acct(opts.account), to = await acct(opts.to);
    if (!from) throw new Error(`There's no account named "${opts.account}"`);
    if (!to) throw new Error(`There's no account named "${opts.to}"`);
    const lines = (await tx.query<{ id: string; posted_date: string; description: string; amount_cents: number; status: string; resolution: string | null; filed_to: string | null }>(
      `select f.id, f.posted_date::text as posted_date, f.description, f.amount_cents, f.status, f.resolution,
              (select string_agg(distinct ca.name, ', ') from transaction_lines tl join accounts ca on ca.id = tl.account_id where tl.transaction_id = f.resolved_transaction_id) as filed_to
         from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
        where f.company_id = $1 and b.account_id = $2 and f.amount_cents > 0 and f.description ilike '%' || $3 || '%' and f.status in ('for_review', 'categorized')
        order by f.posted_date`, [co.id, from.id, opts.matching])).rows.map((l) => ({ ...l, amount_cents: Number(l.amount_cents) }));
    if (!lines.length) throw new Error(`No money coming into ${opts.account} mentions "${opts.matching}"`);
    let moved = 0, cents = 0;
    for (const l of lines) {
      const what = `${l.posted_date} ${money(l.amount_cents)} "${l.description.slice(0, 40)}"`;
      if (l.filed_to === opts.to) { log(`   ${what}: already ${opts.to}`); continue; }
      if (l.status === "categorized" && l.resolution !== "added") { log(`   ${what}: left as it is (${l.resolution === "matched" ? "matched to an existing transaction" : "recorded as a payment"})`); continue; }
      if (l.status === "categorized") await undoLine(db, co.id, l.id, override);
      await addFromFeed(db, co.id, l.id, { memo: `Owner's own money, from ${opts.matching}`, splits: [{ accountId: to.id, amountCents: l.amount_cents }] }, override);
      log(`1. ${what}: was ${l.filed_to ?? "waiting for review"}, now ${opts.to}`);
      moved++; cents += l.amount_cents;
    }
    log(`   Re-filed ${moved} of ${lines.length} lines, ${money(cents)}`);
    const name = `${opts.matching} deposits are ${opts.to}`;
    if ((await tx.query(`select 1 from bank_rules where company_id = $1 and name = $2`, [co.id, name])).rows.length) log(`2. The rule "${name}" is already there`);
    else {
      await saveRule(db, co.id, null, { name, direction: "in", conditions: [{ field: "description", op: "contains", value: opts.matching }], splits: [{ accountId: to.id, percent: 100 }] });
      log(`2. Saved a rule "${name}": new ${opts.matching} deposits are suggested as ${opts.to}, for you to accept`);
    }
  });
}
