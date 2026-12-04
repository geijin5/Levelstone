import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { UserError } from "./lists";
import { createJournalEntry, type Override } from "./accounting";
import { systemAccountId } from "./company";
import { friendlyDbError } from "./transactions";

/**
 * M6 reconciliation (S10 S11 S12, F10).
 *
 * Amounts are in the account's own terms, as its statement prints them: money in the bank, or
 * what's owed on a card. A line is "cleared" once ticked (cleared_items.status = 'cleared') and
 * "reconciled" when a reconciliation that includes it is finished. The beginning balance is always
 * worked out from the reconciled transactions as they stand, so a reconciled transaction changed
 * later (only possible after undoing, or with the override) shows up as a changed beginning balance.
 */

type DbWithTx = Pick<Db, "transaction">;
const noOverride: Override = async () => {};
const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const within = (tx: Queryable): DbWithTx => ({ transaction: (fn) => fn(tx) });
const fmt = (c: number) => `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const RECONCILABLE = ["bank", "credit_card"];
/** +1 when a debit raises the balance the statement shows (bank), -1 when a credit does (card owed) */
const signOf = (type: string) => (type === "credit_card" ? -1 : 1);

function fail(e: unknown): never {
  if (e instanceof UserError) throw e;
  const msg = String((e as Error)?.message);
  if (msg.includes("books are closed")) throw new UserError("The statement date is in a closed period. Enter the closing password to post the adjustment.", "closingPassword");
  if (msg.includes("reconciliations_one_open")) throw new UserError("This account already has a reconciliation in progress. Resume it, or discard it first.");
  friendlyDbError(e);
}

async function accountOf(db: Queryable, companyId: string, accountId: string) {
  const a = (await db.query<{ id: string; name: string; account_type: string }>(`select id, name, account_type from accounts where id = $1 and company_id = $2`, [accountId, companyId])).rows[0];
  if (!a || !RECONCILABLE.includes(a.account_type)) throw new UserError("Choose a bank or credit card account", "accountId");
  return { ...a, sign: signOf(a.account_type) };
}

/** what the reconciled transactions add up to now, in the account's own terms */
async function reconciledBalance(db: Queryable, accountId: string, sign: number): Promise<number> {
  const r = await db.query<{ n: string }>(
    `select coalesce(sum(l.debit_cents - l.credit_cents), 0)::bigint as n
       from ledger_entries l join cleared_items ci on ci.transaction_id = l.transaction_id and ci.account_id = l.account_id
      where l.account_id = $1 and ci.status = 'reconciled'`,
    [accountId],
  );
  return sign * Number(r.rows[0].n);
}

// ---------------------------------------------------------------------------
// S10 start
// ---------------------------------------------------------------------------

export type ReconcileAccount = {
  account_id: string; name: string; account_type: "bank" | "credit_card"; beginning_cents: number; book_cents: number;
  last_end_date: string | null; in_progress: { id: string; statement_end_date: string; ending_balance_cents: number } | null;
};

export async function reconcileAccounts(db: Queryable, companyId: string): Promise<ReconcileAccount[]> {
  const r = await db.query<{ account_id: string; name: string; account_type: "bank" | "credit_card"; rec_net: string; book_net: string; last_end_date: string | null; open_id: string | null; open_end: string | null; open_ending: string | null }>(
    `select a.id as account_id, a.name, a.account_type,
            coalesce((select sum(l.debit_cents - l.credit_cents) from ledger_entries l join cleared_items ci on ci.transaction_id = l.transaction_id and ci.account_id = l.account_id
                       where l.account_id = a.id and ci.status = 'reconciled'), 0)::bigint as rec_net,
            coalesce((select sum(l.debit_cents - l.credit_cents) from ledger_entries l where l.account_id = a.id), 0)::bigint as book_net,
            (select max(statement_end_date)::text from reconciliations r where r.account_id = a.id and r.status = 'completed') as last_end_date,
            o.id as open_id, o.statement_end_date::text as open_end, o.ending_balance_cents as open_ending
       from accounts a left join reconciliations o on o.account_id = a.id and o.status = 'in_progress'
      where a.company_id = $1 and a.is_active and a.account_type in ('bank','credit_card')
      order by a.account_type, a.number nulls last, a.name`,
    [companyId],
  );
  return r.rows.map((a) => {
    const s = signOf(a.account_type);
    return {
      account_id: a.account_id, name: a.name, account_type: a.account_type, last_end_date: a.last_end_date,
      beginning_cents: s * Number(a.rec_net), book_cents: s * Number(a.book_net),
      in_progress: a.open_id ? { id: a.open_id, statement_end_date: a.open_end!, ending_balance_cents: Number(a.open_ending) } : null,
    };
  });
}

export const startInput = z.object({
  accountId: z.string().uuid("Choose the account to reconcile"),
  statementEndDate: isoDate,
  endingBalanceCents: z.number({ message: "Enter the ending balance from your statement" }).int().min(-1e13).max(1e13),
});

/** open a reconciliation. Lines already tied to the bank's own lines (S05) come ticked. */
export async function startReconciliation(db: DbWithTx, companyId: string, raw: z.input<typeof startInput>): Promise<string> {
  const input = startInput.parse(raw);
  return db.transaction(async (tx) => {
    try {
      const a = await accountOf(tx, companyId, input.accountId);
      const open = (await tx.query<{ id: string }>(`select id from reconciliations where account_id = $1 and status = 'in_progress'`, [a.id])).rows[0];
      if (open) throw new UserError("This account already has a reconciliation in progress. Resume it, or discard it first.");
      const last = (await tx.query<{ d: string | null }>(`select max(statement_end_date)::text as d from reconciliations where account_id = $1 and status = 'completed'`, [a.id])).rows[0].d;
      if (last && input.statementEndDate <= last) throw new UserError(`You've already reconciled through ${last}. Use a later statement date.`, "statementEndDate");
      const beginning = await reconciledBalance(tx, a.id, a.sign);
      const id = (await tx.query<{ id: string }>(
        `insert into reconciliations (company_id, account_id, statement_end_date, beginning_balance_cents, ending_balance_cents) values ($1,$2,$3,$4,$5) returning id`,
        [companyId, a.id, input.statementEndDate, beginning, input.endingBalanceCents],
      )).rows[0].id;
      await tx.query(
        `insert into cleared_items (company_id, transaction_id, account_id, status, reconciliation_id, cleared_amount_cents)
         select $1, t.id, $2, 'cleared', $3, $5 * sum(l.debit_cents - l.credit_cents)
           from transactions t join ledger_entries l on l.transaction_id = t.id and l.account_id = $2
          where t.company_id = $1 and t.voided_at is null and t.txn_date <= $4::date
            and exists (select 1 from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
                         where b.account_id = $2 and f.status = 'categorized'
                           and (f.resolved_transaction_id = t.id or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = f.id and m.transaction_id = t.id)))
          group by t.id having sum(l.debit_cents - l.credit_cents) <> 0
         on conflict (transaction_id, account_id) do nothing`,
        [companyId, a.id, id, input.statementEndDate, a.sign],
      );
      return id;
    } catch (e) {
      fail(e);
    }
  });
}

// ---------------------------------------------------------------------------
// S11 workspace
// ---------------------------------------------------------------------------

export type RecLine = {
  id: string; txn_type: string; doc_number: string | null; txn_date: string; contact: string | null; memo: string | null;
  /** in the account's own terms */
  cents: number;
  /** money out (a payment, a charge) or in (a deposit, a card payment), as the account holder sees it */
  out: boolean;
  cleared: boolean;
};
export type Workspace = {
  id: string; status: "in_progress" | "completed" | "undone"; account_id: string; account: string; account_type: "bank" | "credit_card";
  statement_end_date: string; beginning_cents: number; ending_cents: number;
  lines: RecLine[]; cleared_in_cents: number; cleared_out_cents: number; cleared_balance_cents: number; difference_cents: number;
};

async function loadRec(db: Queryable, companyId: string, id: string) {
  const r = (await db.query<{ id: string; status: "in_progress" | "completed" | "undone"; account_id: string; statement_end_date: string; beginning_balance_cents: string; ending_balance_cents: string; adjustment_transaction_id: string | null; completed_at: string | null }>(
    `select id, status, account_id, statement_end_date::text, beginning_balance_cents, ending_balance_cents, adjustment_transaction_id, (select (r2.completed_at at time zone co.timezone)::date::text from reconciliations r2 join companies co on co.id = r2.company_id where r2.id = reconciliations.id) as completed_at from reconciliations where id = $1 and company_id = $2`,
    [id, companyId],
  )).rows[0];
  return r ? { ...r, beginning_balance_cents: Number(r.beginning_balance_cents), ending_balance_cents: Number(r.ending_balance_cents) } : null;
}

async function lines(db: Queryable, companyId: string, accountId: string, sign: number, endDate: string): Promise<RecLine[]> {
  const r = await db.query<{ id: string; txn_type: string; doc_number: string | null; txn_date: string; contact: string | null; memo: string | null; net: string; status: string | null }>(
    `select t.id, t.txn_type, t.doc_number, t.txn_date::text as txn_date, c.display_name as contact,
            coalesce(max(l.memo), t.private_note) as memo, sum(l.debit_cents - l.credit_cents)::bigint as net, ci.status
       from ledger_entries l join transactions t on t.id = l.transaction_id
       left join contacts c on c.id = t.contact_id
       left join cleared_items ci on ci.transaction_id = t.id and ci.account_id = l.account_id
      where l.company_id = $1 and l.account_id = $2 and t.voided_at is null and t.txn_date <= $3::date
        and (ci.status is null or ci.status = 'cleared')
      group by t.id, c.display_name, ci.status
     having sum(l.debit_cents - l.credit_cents) <> 0
      order by t.txn_date, t.created_at`,
    [companyId, accountId, endDate],
  );
  return r.rows.map((x) => {
    const cents = sign * Number(x.net);
    // the holder's view: a bank debit is money in; a card credit (more owed) is money out
    const holder = sign === 1 ? cents : -cents;
    return { id: x.id, txn_type: x.txn_type, doc_number: x.doc_number, txn_date: x.txn_date, contact: x.contact, memo: x.memo, cents, out: holder < 0, cleared: x.status === "cleared" };
  });
}

export async function workspace(db: Queryable, companyId: string, id: string): Promise<Workspace | null> {
  const rec = await loadRec(db, companyId, id);
  if (!rec) return null;
  const a = (await db.query<{ name: string; account_type: "bank" | "credit_card" }>(`select name, account_type from accounts where id = $1`, [rec.account_id])).rows[0];
  const sign = signOf(a.account_type);
  const beginning = rec.status === "in_progress" ? await reconciledBalance(db, rec.account_id, sign) : rec.beginning_balance_cents;
  const ls = rec.status === "in_progress" ? await lines(db, companyId, rec.account_id, sign, rec.statement_end_date) : [];
  const ticked = ls.filter((l) => l.cleared);
  const clearedSum = ticked.reduce((s, l) => s + l.cents, 0);
  const holder = (c: number) => (sign === 1 ? c : -c);
  return {
    id: rec.id, status: rec.status, account_id: rec.account_id, account: a.name, account_type: a.account_type,
    statement_end_date: rec.statement_end_date, beginning_cents: beginning, ending_cents: rec.ending_balance_cents, lines: ls,
    cleared_in_cents: ticked.filter((l) => !l.out).reduce((s, l) => s + Math.abs(holder(l.cents)), 0),
    cleared_out_cents: ticked.filter((l) => l.out).reduce((s, l) => s + Math.abs(holder(l.cents)), 0),
    cleared_balance_cents: beginning + clearedSum,
    difference_cents: rec.ending_balance_cents - (beginning + clearedSum),
  };
}

async function lockOpen(tx: Queryable, companyId: string, id: string) {
  const rec = (await tx.query<{ status: string; account_id: string; statement_end_date: string }>(
    `select status, account_id, statement_end_date::text from reconciliations where id = $1 and company_id = $2 for update`, [id, companyId])).rows[0];
  if (!rec) throw new UserError("That reconciliation no longer exists");
  if (rec.status !== "in_progress") throw new UserError("That reconciliation is already finished. Refresh to see it.");
  const a = await accountOf(tx, companyId, rec.account_id);
  return { ...rec, sign: a.sign, account_type: a.account_type };
}

/** tick or untick lines; only lines on this statement that aren't reconciled already */
export async function setCleared(db: DbWithTx, companyId: string, id: string, ids: string[], on: boolean): Promise<number> {
  const want = z.array(uuid).max(5000).parse([...new Set(ids)]);
  return db.transaction(async (tx) => {
    try {
      const rec = await lockOpen(tx, companyId, id);
      const ok = new Map((await lines(tx, companyId, rec.account_id, rec.sign, rec.statement_end_date)).map((l) => [l.id, l]));
      const pick = want.filter((x) => ok.has(x));
      if (pick.length !== want.length) throw new UserError("Some of those lines aren't on this statement any more. Refresh the page.");
      if (on) {
        for (const t of pick) {
          await tx.query(
            `insert into cleared_items (company_id, transaction_id, account_id, status, reconciliation_id, cleared_amount_cents) values ($1,$2,$3,'cleared',$4,$5)
             on conflict (transaction_id, account_id) do update set reconciliation_id = excluded.reconciliation_id, cleared_amount_cents = excluded.cleared_amount_cents, updated_at = now()
              where cleared_items.status = 'cleared'`,
            [companyId, t, rec.account_id, id, ok.get(t)!.cents],
          );
        }
      } else {
        await tx.query(`delete from cleared_items where account_id = $1 and status = 'cleared' and transaction_id = any($2::uuid[])`, [rec.account_id, pick]);
      }
      return pick.length;
    } catch (e) {
      fail(e);
    }
  });
}

export const editInput = z.object({ statementEndDate: isoDate, endingBalanceCents: startInput.shape.endingBalanceCents });

export async function editStatement(db: DbWithTx, companyId: string, id: string, raw: z.input<typeof editInput>) {
  const input = editInput.parse(raw);
  await db.transaction(async (tx) => {
    try {
      const rec = await lockOpen(tx, companyId, id);
      const last = (await tx.query<{ d: string | null }>(`select max(statement_end_date)::text as d from reconciliations where account_id = $1 and status = 'completed'`, [rec.account_id])).rows[0].d;
      if (last && input.statementEndDate <= last) throw new UserError(`You've already reconciled through ${last}. Use a later statement date.`, "statementEndDate");
      await tx.query(`update reconciliations set statement_end_date = $2, ending_balance_cents = $3, updated_at = now() where id = $1`, [id, input.statementEndDate, input.endingBalanceCents]);
    } catch (e) {
      fail(e);
    }
  });
}

/** close without saving: lines ticked in this reconciliation are unticked and it's gone */
export async function discardReconciliation(db: DbWithTx, companyId: string, id: string) {
  await db.transaction(async (tx) => {
    try {
      await lockOpen(tx, companyId, id);
      await tx.query(`delete from cleared_items where reconciliation_id = $1 and status = 'cleared'`, [id]);
      await tx.query(`delete from reconciliations where id = $1`, [id]);
    } catch (e) {
      fail(e);
    }
  });
}

/**
 * finish: every ticked line on the statement becomes reconciled. A difference left over is refused,
 * unless `adjust` is set: then a journal entry for the difference (against Reconciliation
 * differences) is posted on the statement date and reconciled with the rest.
 */
export async function finishReconciliation(db: DbWithTx, companyId: string, id: string, opts: { adjust?: boolean } = {}, override: Override = noOverride) {
  return db.transaction(async (tx) => {
    try {
      const rec = await lockOpen(tx, companyId, id);
      const w = (await workspace(tx, companyId, id))!;
      let adjustmentId: string | null = null;
      if (w.difference_cents !== 0) {
        if (!opts.adjust) throw new UserError(`The difference is ${fmt(w.difference_cents)}. Tick or untick lines until it's zero, or finish with an adjustment.`, "difference");
        const other = await systemAccountId(tx, companyId, "reconciliation_discrepancies");
        // raise (or lower) the account's balance, in its own terms, by the difference
        const raise = w.difference_cents > 0;
        const amt = Math.abs(w.difference_cents);
        const accountDebit = rec.sign === 1 ? raise : !raise;
        adjustmentId = await createJournalEntry(within(tx), companyId, {
          txnDate: rec.statement_end_date, isAdjusting: true, memo: `Reconciliation adjustment, ${w.account} statement ending ${rec.statement_end_date}`,
          lines: [
            { accountId: rec.account_id, debitCents: accountDebit ? amt : 0, creditCents: accountDebit ? 0 : amt, description: "Reconciliation adjustment" },
            { accountId: other, debitCents: accountDebit ? 0 : amt, creditCents: accountDebit ? amt : 0, description: "Reconciliation adjustment" },
          ],
        }, override);
        await tx.query(
          `insert into cleared_items (company_id, transaction_id, account_id, status, reconciliation_id, cleared_amount_cents) values ($1,$2,$3,'cleared',$4,$5)`,
          [companyId, adjustmentId, rec.account_id, id, w.difference_cents],
        );
      }
      await tx.query(
        `update cleared_items ci set status = 'reconciled', reconciliation_id = $2, updated_at = now()
           from transactions t
          where t.id = ci.transaction_id and ci.account_id = $1 and ci.status = 'cleared' and t.voided_at is null and t.txn_date <= $3::date`,
        [rec.account_id, id, rec.statement_end_date],
      );
      await tx.query(
        `update reconciliations set status = 'completed', beginning_balance_cents = $2, adjustment_transaction_id = $3, completed_by = app_auth.uid(), completed_at = now(), updated_at = now() where id = $1`,
        [id, w.beginning_cents, adjustmentId],
      );
      return { adjustmentId, differenceCents: w.difference_cents };
    } catch (e) {
      fail(e);
    }
  });
}

/** undo the latest finished reconciliation of an account: its lines go back to cleared (still ticked) */
export async function undoReconciliation(db: DbWithTx, companyId: string, id: string) {
  await db.transaction(async (tx) => {
    try {
      const rec = (await tx.query<{ status: string; account_id: string }>(`select status, account_id from reconciliations where id = $1 and company_id = $2 for update`, [id, companyId])).rows[0];
      if (!rec) throw new UserError("That reconciliation no longer exists");
      if (rec.status !== "completed") throw new UserError("Only a finished reconciliation can be undone");
      const latest = (await tx.query<{ id: string }>(`select id from reconciliations where account_id = $1 and status = 'completed' order by statement_end_date desc, completed_at desc limit 1`, [rec.account_id])).rows[0];
      if (latest.id !== id) throw new UserError("Undo the later reconciliations of this account first. Only the latest can be undone.");
      if ((await tx.query(`select 1 from reconciliations where account_id = $1 and status = 'in_progress'`, [rec.account_id])).rows.length) {
        throw new UserError("Finish or discard the reconciliation in progress on this account first.");
      }
      await tx.query(`update cleared_items set status = 'cleared', updated_at = now() where reconciliation_id = $1 and status = 'reconciled'`, [id]);
      await tx.query(`update reconciliations set status = 'undone', updated_at = now() where id = $1`, [id]);
    } catch (e) {
      fail(e);
    }
  });
}

// ---------------------------------------------------------------------------
// S12 history and report
// ---------------------------------------------------------------------------

export type HistoryRow = {
  id: string; account_id: string; account: string; statement_end_date: string; ending_cents: number; beginning_cents: number;
  status: "completed" | "undone"; completed_at: string | null; adjustment_cents: number | null; adjustment_id: string | null; latest: boolean;
};

export async function reconcileHistory(db: Queryable, companyId: string, accountId?: string | null): Promise<HistoryRow[]> {
  const r = await db.query<HistoryRow & { adjustment_net: string | null; account_type: string }>(
    `select r.id, r.account_id, a.name as account, a.account_type, r.statement_end_date::text, r.ending_balance_cents as ending_cents, r.beginning_balance_cents as beginning_cents,
            r.status, (select (r2.completed_at at time zone co.timezone)::date::text from reconciliations r2 join companies co on co.id = r2.company_id where r2.id = r.id) as completed_at, r.adjustment_transaction_id as adjustment_id,
            (select sum(l.debit_cents - l.credit_cents) from ledger_entries l where l.transaction_id = r.adjustment_transaction_id and l.account_id = r.account_id)::bigint as adjustment_net,
            r.id = (select x.id from reconciliations x where x.account_id = r.account_id and x.status = 'completed' order by x.statement_end_date desc, x.completed_at desc limit 1) as latest
       from reconciliations r join accounts a on a.id = r.account_id
      where r.company_id = $1 and r.status in ('completed','undone') and ($2::uuid is null or r.account_id = $2)
      order by a.name, r.statement_end_date desc, r.completed_at desc`,
    [companyId, accountId ?? null],
  );
  return r.rows.map(({ adjustment_net, account_type, ...x }) => ({
    ...x, ending_cents: Number(x.ending_cents), beginning_cents: Number(x.beginning_cents),
    adjustment_cents: adjustment_net == null ? null : signOf(account_type) * Number(adjustment_net),
  }));
}

export type RecReport = {
  id: string; account: string; account_type: "bank" | "credit_card"; status: "completed" | "undone"; statement_end_date: string; completed_at: string | null;
  beginning_cents: number; ending_cents: number; adjustment_cents: number;
  cleared: RecLine[]; uncleared: RecLine[];
};

/** what was reconciled, and what was still outstanding on the statement date */
export async function reconcileReport(db: Queryable, companyId: string, id: string): Promise<RecReport | null> {
  const rec = await loadRec(db, companyId, id);
  if (!rec || rec.status === "in_progress") return null;
  const a = (await db.query<{ name: string; account_type: "bank" | "credit_card" }>(`select name, account_type from accounts where id = $1`, [rec.account_id])).rows[0];
  const sign = signOf(a.account_type);
  const toLine = (x: { id: string; txn_type: string; doc_number: string | null; txn_date: string; contact: string | null; memo: string | null; net: string }): RecLine => {
    const cents = sign * Number(x.net);
    return { id: x.id, txn_type: x.txn_type, doc_number: x.doc_number, txn_date: x.txn_date, contact: x.contact, memo: x.memo, cents, out: (sign === 1 ? cents : -cents) < 0, cleared: true };
  };
  const q = (where: string) => db.query<{ id: string; txn_type: string; doc_number: string | null; txn_date: string; contact: string | null; memo: string | null; net: string }>(
    `select t.id, t.txn_type, t.doc_number, t.txn_date::text as txn_date, c.display_name as contact, coalesce(max(l.memo), t.private_note) as memo, sum(l.debit_cents - l.credit_cents)::bigint as net
       from ledger_entries l join transactions t on t.id = l.transaction_id left join contacts c on c.id = t.contact_id
       left join cleared_items ci on ci.transaction_id = t.id and ci.account_id = l.account_id
      where l.company_id = $1 and l.account_id = $2 and ${where}
      group by t.id, c.display_name having sum(l.debit_cents - l.credit_cents) <> 0 order by t.txn_date, t.created_at`,
    [companyId, rec.account_id, id, rec.statement_end_date],
  );
  const cleared = (await q(`ci.reconciliation_id = $3 and $4::date is not null`)).rows.map(toLine);
  // outstanding when it was finished: in the books by then, dated on or before the statement, not in
  // this one, and not reconciled before it (lines a later reconciliation cleared still count)
  const uncleared = (await q(
    `t.voided_at is null and t.txn_date <= $4::date
     and t.created_at <= (select completed_at from reconciliations where id = $3)
     and (ci.id is null or ci.reconciliation_id is null or (ci.reconciliation_id <> $3 and (ci.status = 'cleared'
          or (select later.statement_end_date > $4::date from reconciliations later where later.id = ci.reconciliation_id))))`,
  )).rows.map((l) => ({ ...toLine(l), cleared: false }));
  const adj = rec.adjustment_transaction_id ? cleared.find((l) => l.id === rec.adjustment_transaction_id)?.cents ?? 0 : 0;
  return {
    id, account: a.name, account_type: a.account_type, status: rec.status, statement_end_date: rec.statement_end_date, completed_at: rec.completed_at,
    beginning_cents: rec.beginning_balance_cents, ending_cents: rec.ending_balance_cents, adjustment_cents: adj, cleared, uncleared,
  };
}
