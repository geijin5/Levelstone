import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { normalizeText } from "@/lib/banking/parse";
import { UserError } from "./lists";
import { createTransfer, type Override } from "./accounting";
import { ensureBankAccount, PAYOUT_BATCH, suggestNewLines, undoLine } from "./banking";
import { friendlyDbError } from "./transactions";

/**
 * Cleaning up bank lines that came in more than once, or into the wrong account (Banking → Clean up).
 *
 *  - Duplicates: the same money from two sources in one account. Two kinds are near certain: a payout
 *    batch ("6 Activities") from a Square statement when the Square feed already has each sale, and a
 *    line with the same amount, close date and similar text from another file or feed. Lines with only
 *    the same amount are shown as weaker matches, for a person to decide.
 *  - Move: lines from a statement file uploaded into the wrong account go to the right one, back in
 *    For review there. What they became in the books is deleted first.
 *  - Transfers: the same money leaving one of your accounts and arriving in another, filed as two
 *    separate things (owner draws and owner investment, say), becomes one transfer.
 *
 * Every action shows what it will change before it does it, and runs in one database transaction.
 */

type DbWithTx = Pick<Db, "transaction">;
const noOverride: Override = async () => {};
const within = (tx: Queryable): DbWithTx => ({ transaction: (fn) => fn(tx) });
const uuid = z.string().uuid();

function closedOr(e: unknown): never {
  if (e instanceof UserError) throw e;
  if (String((e as Error)?.message).includes("books are closed")) throw new UserError("Some of these lines are in a closed period. Enter the closing password to change them.", "closingPassword");
  friendlyDbError(e);
}

/** feed lines that are sales, fees or refunds: never a transfer, never a duplicate of a statement line */
const FEED_SALE = /^square:(pay|fee|ref|reffee):/;
const TRANSFERISH = /\b(TRANSFER|XFER|PAYOUT|INSTANT TRANSFER|TO SAVINGS|FROM SAVINGS|TO CHECKING|FROM CHECKING)\b/;
const MAX_DAYS = 3;

/** pg_trgm's similarity, in JS: shared three-letter pieces of the words, over all of them */
export function textSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const out = new Set<string>();
    for (const w of normalizeText(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
      const p = `  ${w} `;
      for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3));
    }
    return out;
  };
  const x = grams(a), y = grams(b);
  if (!x.size && !y.size) return 1;
  let both = 0;
  for (const g of x) if (y.has(g)) both++;
  return both / (x.size + y.size - both);
}

const days = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

export type CleanLine = {
  id: string; account_id: string; account_name: string; posted_date: string; amount_cents: number; description: string;
  status: "for_review" | "categorized"; external_id: string; import_job_id: string | null;
  /** where it came from: a file's name, "Square feed" or "Bank feed" */
  source: string; source_key: string; imported_at: string;
  /** how it's in the books now: "Deposit · Product sales", "Transfer", or null if waiting for review */
  filed_as: string | null; txn_type: string | null; resolved_transaction_id: string | null; resolution: string | null;
};

async function loadAccountLines(db: Queryable, companyId: string, where: string, params: unknown[]): Promise<CleanLine[]> {
  const r = await db.query<CleanLine>(
    `select f.id, b.account_id, a.name as account_name, f.posted_date::text as posted_date, f.amount_cents, f.description, f.status, f.external_id, f.import_job_id,
            case when j.id is not null then j.file_name when f.external_id like 'square:%' then 'Square feed' when f.external_id like 'plaid:%' then 'Bank feed' else 'Another source' end as source,
            coalesce('file:' || f.import_job_id::text, split_part(f.external_id, ':', 1)) as source_key,
            coalesce(j.created_at, f.created_at)::text as imported_at,
            t.txn_type, f.resolved_transaction_id, f.resolution,
            case when f.status <> 'categorized' then null
                 when f.resolution = 'matched' then 'Matched to a transaction'
                 when t.id is null then 'In your books'
                 else initcap(replace(t.txn_type, '_', ' ')) || coalesce(' · ' || (
                   select case when count(*) > 1 then 'split' else min(ca.name) end from transaction_lines tl join accounts ca on ca.id = tl.account_id where tl.transaction_id = t.id),
                   case when t.txn_type = 'transfer' then ' · ' || (select name from accounts where id = case when t.account_id = b.account_id then t.to_account_id else t.account_id end) end, '') end as filed_as
       from bank_feed_txns f
       join bank_accounts b on b.id = f.bank_account_id
       join accounts a on a.id = b.account_id
       left join import_jobs j on j.id = f.import_job_id
       left join transactions t on t.id = f.resolved_transaction_id
      where f.company_id = $1 and f.status in ('for_review','categorized') and ${where}
      order by f.posted_date, f.created_at`,
    [companyId, ...params],
  );
  return r.rows.map((l) => ({ ...l, amount_cents: Number(l.amount_cents) }));
}

// ---------------------------------------------------------------------------
// duplicates
// ---------------------------------------------------------------------------

export type DuplicatePair = { keep: CleanLine; remove: CleanLine; similarity: number; days: number };
export type Duplicates = {
  /** payout batches from a statement that the Square feed already has sale by sale */
  batches: CleanLine[];
  /** same amount, within 3 days, similar description, different source */
  likely: DuplicatePair[];
  /** same amount within 3 days from a different source, but the text doesn't look alike */
  weaker: DuplicatePair[];
  /** the first day the Square feed covers in this account, if it has one */
  feedStart: string | null;
};

/** of two copies, keep the feed's (it has the detail), else the one imported first */
function order(a: CleanLine, b: CleanLine): { keep: CleanLine; remove: CleanLine } {
  const isFeed = (l: CleanLine) => !l.import_job_id;
  if (isFeed(a) !== isFeed(b)) return isFeed(a) ? { keep: a, remove: b } : { keep: b, remove: a };
  return a.imported_at <= b.imported_at ? { keep: a, remove: b } : { keep: b, remove: a };
}

export async function findDuplicates(db: Queryable, companyId: string, accountId: string): Promise<Duplicates> {
  const lines = await loadAccountLines(db, companyId, `b.account_id = $2`, [accountId]);
  const sales = lines.filter((l) => /^square:pay:/.test(l.external_id)).map((l) => l.posted_date).sort();
  const feedStart = sales[0] ?? null;
  const batches = feedStart ? lines.filter((l) => l.import_job_id && PAYOUT_BATCH.test(l.description.trim()) && l.posted_date >= feedStart) : [];
  const taken = new Set(batches.map((l) => l.id));

  // candidate pairs: same amount, close dates, different source. Feed sales and fees can only pair
  // with each other's copies (they have their own ids), so they're left out.
  const byAmount = new Map<number, CleanLine[]>();
  for (const l of lines) {
    if (taken.has(l.id) || FEED_SALE.test(l.external_id)) continue;
    const g = byAmount.get(l.amount_cents) ?? [];
    g.push(l);
    byAmount.set(l.amount_cents, g);
  }
  const cands: DuplicatePair[] = [];
  for (const g of byAmount.values()) {
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length; j++) {
        const a = g[i], b = g[j];
        if (a.source_key === b.source_key) continue;
        const d = days(a.posted_date, b.posted_date);
        if (d > MAX_DAYS) continue;
        // two uploads of the same statement: the import already skipped its exact copies
        if (a.import_job_id && b.import_job_id && a.source === b.source) continue;
        // same day and same text: the import already counted these, so a later file had one more (a second coffee)
        if (d === 0 && normalizeText(a.description) === normalizeText(b.description)) continue;
        // already one transaction (a transfer seen from both sides can't be in one account, but a match can)
        if (a.resolved_transaction_id && a.resolved_transaction_id === b.resolved_transaction_id) continue;
        cands.push({ ...order(a, b), similarity: textSimilarity(a.description, b.description), days: d });
      }
    }
  }
  // the closest pairs claim their lines first: most alike, then nearest in date
  cands.sort((x, y) => y.similarity - x.similarity || x.days - y.days);
  const likely: DuplicatePair[] = [], weaker: DuplicatePair[] = [];
  for (const p of cands) {
    if (taken.has(p.keep.id) || taken.has(p.remove.id)) continue;
    taken.add(p.keep.id);
    taken.add(p.remove.id);
    (p.similarity >= 0.4 ? likely : weaker).push(p);
  }
  const byDate = (x: DuplicatePair, y: DuplicatePair) => x.remove.posted_date.localeCompare(y.remove.posted_date);
  return { batches, likely: likely.sort(byDate), weaker: weaker.sort(byDate), feedStart };
}

/** take a line back out of the books (deleting what it made, or unlinking a match), then exclude it */
async function unfile(tx: Queryable, companyId: string, id: string, override: Override) {
  const s = (await tx.query<{ status: string }>(`select status from bank_feed_txns where id = $1 and company_id = $2 for update`, [id, companyId])).rows[0];
  if (!s) throw new UserError("One of those lines no longer exists. Refresh the page.");
  if (s.status === "categorized") await undoLine(within(tx), companyId, id, override);
}

const idsInput = z.array(uuid).min(1, "Choose at least one line").max(2000);

/**
 * Exclude the chosen lines. Ones already in the books are taken out first. A line that shared its
 * transaction with another (a transfer with its other side) sends that one back to For review too;
 * the count of those is returned so the person knows to look.
 */
export async function removeDuplicates(db: DbWithTx, companyId: string, rawIds: string[], override: Override = noOverride): Promise<{ removed: number; reopened: number }> {
  const ids = [...new Set(idsInput.parse(rawIds))];
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      const siblings = await tx.query<{ id: string }>(
        `select o.id from bank_feed_txns f join bank_feed_txns o on o.resolved_transaction_id = f.resolved_transaction_id and o.id <> f.id
          where f.company_id = $1 and f.id = any($2::uuid[]) and f.status = 'categorized' and f.resolution <> 'matched' and o.status = 'categorized' and not o.id = any($2::uuid[])`,
        [companyId, ids],
      );
      for (const id of ids) await unfile(tx, companyId, id, override);
      const r = await tx.query(
        `update bank_feed_txns set status = 'excluded', suggestion = null, rule_id = null, resolved_by = app_auth.uid(), resolved_at = now(), updated_at = now()
          where company_id = $1 and id = any($2::uuid[]) and status = 'for_review' returning id`,
        [companyId, ids],
      );
      const reopened = siblings.rows.length
        ? (await tx.query<{ n: number }>(`select count(*)::int n from bank_feed_txns where id = any($1::uuid[]) and status = 'for_review'`, [siblings.rows.map((x) => x.id)])).rows[0].n
        : 0;
      return { removed: r.rows.length, reopened };
    } catch (e) {
      closedOr(e);
    }
  });
}

// ---------------------------------------------------------------------------
// moving lines to another account
// ---------------------------------------------------------------------------

export type ImportFile = { id: string; file_name: string; imported: string; lines: number; in_books: number; first: string | null; last: string | null };

/** the statement files whose lines are in this account, newest first */
export async function importFiles(db: Queryable, companyId: string, accountId: string): Promise<ImportFile[]> {
  const r = await db.query<ImportFile>(
    `select j.id, j.file_name, j.created_at::date::text as imported,
            count(f.id)::int as lines, count(f.id) filter (where f.status = 'categorized')::int as in_books,
            min(f.posted_date)::text as first, max(f.posted_date)::text as last
       from import_jobs j
       join bank_feed_txns f on f.import_job_id = j.id and f.status in ('for_review','categorized')
       join bank_accounts b on b.id = f.bank_account_id
      where j.company_id = $1 and b.account_id = $2
      group by j.id order by j.created_at desc`,
    [companyId, accountId],
  );
  return r.rows;
}

export const moveInput = z.object({
  fromAccountId: uuid,
  toAccountId: z.string().uuid("Choose the account these lines belong in"),
  importJobId: uuid.nullable().optional(),
  lineIds: z.array(uuid).max(5000).nullable().optional(),
}).refine((m) => m.importJobId || m.lineIds?.length, "Choose a file, or the lines to move");

export type MovePreview = { lines: number; inBooks: number; alreadyThere: number; fromName: string; toName: string };

async function linesToMove(tx: Queryable, companyId: string, m: z.output<typeof moveInput>) {
  const lines = await loadAccountLines(tx, companyId, `b.account_id = $2 and ($3::uuid is null or f.import_job_id = $3) and ($4::uuid[] is null or f.id = any($4::uuid[]))`,
    [m.fromAccountId, m.importJobId ?? null, m.lineIds?.length ? m.lineIds : null]);
  if (lines.some((l) => !l.import_job_id)) throw new UserError("Lines from a bank or Square connection can't be moved: the connection would bring them back. Only lines from uploaded statements can.");
  return lines;
}

async function accountName(tx: Queryable, companyId: string, id: string) {
  return (await tx.query<{ name: string }>(`select name from accounts where id = $1 and company_id = $2`, [id, companyId])).rows[0]?.name ?? "that account";
}

/** what moving would do, without doing it */
export async function previewMove(db: Queryable, companyId: string, raw: z.input<typeof moveInput>): Promise<MovePreview> {
  const m = moveInput.parse(raw);
  if (m.fromAccountId === m.toAccountId) throw new UserError("Choose a different account to move them to", "toAccountId");
  const lines = await linesToMove(db, companyId, m);
  const there = await db.query<{ n: number }>(
    `select count(*)::int n from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
      where b.account_id = $2 and f.company_id = $1 and f.external_id = any($3::text[])`,
    [companyId, m.toAccountId, lines.map((l) => l.external_id)],
  );
  return { lines: lines.length, inBooks: lines.filter((l) => l.status === "categorized").length, alreadyThere: there.rows[0].n, fromName: await accountName(db, companyId, m.fromAccountId), toName: await accountName(db, companyId, m.toAccountId) };
}

/**
 * Move statement lines to the account they belong to. What they became in the books is deleted (a
 * transfer's other side goes back to For review in its account), and they wait in For review in the
 * new account, with fresh suggestions, including transfers to lines already there.
 * A line the new account already has (same bank id) is excluded rather than moved.
 */
export async function moveLines(db: DbWithTx, companyId: string, raw: z.input<typeof moveInput>, override: Override = noOverride): Promise<{ moved: number; alreadyThere: number; autoAdded: number }> {
  const m = moveInput.parse(raw);
  if (m.fromAccountId === m.toAccountId) throw new UserError("Choose a different account to move them to", "toAccountId");
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      const to = await ensureBankAccount(tx, companyId, m.toAccountId);
      const lines = await linesToMove(tx, companyId, m);
      if (!lines.length) throw new UserError("There are no lines to move. Refresh the page.");
      for (const l of lines) await unfile(tx, companyId, l.id, override);
      const ids = lines.map((l) => l.id);
      const clash = await tx.query<{ id: string }>(
        `update bank_feed_txns f set status = 'excluded', suggestion = null, rule_id = null, resolved_by = app_auth.uid(), resolved_at = now(), updated_at = now()
          where f.id = any($1::uuid[]) and exists (select 1 from bank_feed_txns o where o.bank_account_id = $2 and o.external_id = f.external_id) returning f.id`,
        [ids, to.id],
      );
      const gone = new Set(clash.rows.map((x) => x.id));
      const moving = ids.filter((id) => !gone.has(id));
      if (moving.length) {
        await tx.query(
          `update bank_feed_txns set bank_account_id = $2, status = 'for_review', suggestion = null, rule_id = null, resolved_transaction_id = null, resolution = null, resolved_by = null, resolved_at = null, updated_at = now()
            where id = any($1::uuid[])`,
          [moving, to.id],
        );
      }
      // the file itself belongs to the new account once none of its lines are left behind
      const jobs = [...new Set(lines.map((l) => l.import_job_id!))];
      await tx.query(
        `update import_jobs j set bank_account_id = $2 where j.id = any($1::uuid[])
            and not exists (select 1 from bank_feed_txns f where f.import_job_id = j.id and f.bank_account_id <> $2 and f.status in ('for_review','categorized'))`,
        [jobs, to.id],
      );
      const autoAdded = await suggestNewLines(tx, companyId, moving);
      return { moved: moving.length, alreadyThere: gone.size, autoAdded };
    } catch (e) {
      closedOr(e);
    }
  });
}

// ---------------------------------------------------------------------------
// transfers between your accounts
// ---------------------------------------------------------------------------

export type TransferPair = { line: CleanLine; other: CleanLine; days: number; looksLikeTransfer: boolean };

/**
 * The same money leaving one of your accounts and arriving in another: opposite amounts within 3 days,
 * not already one transfer. Pairs whose text says "transfer" or "payout" come first.
 */
export async function findTransferPairs(db: Queryable, companyId: string, accountId: string): Promise<TransferPair[]> {
  const here = (await loadAccountLines(db, companyId, `b.account_id = $2`, [accountId])).filter((l) => !FEED_SALE.test(l.external_id));
  if (!here.length) return [];
  const there = (await loadAccountLines(db, companyId,
    `b.account_id <> $2 and exists (select 1 from bank_feed_txns h join bank_accounts hb on hb.id = h.bank_account_id
        where hb.account_id = $2 and h.status in ('for_review','categorized') and h.amount_cents = -f.amount_cents and abs(h.posted_date - f.posted_date) <= ${MAX_DAYS})`,
    [accountId])).filter((l) => !FEED_SALE.test(l.external_id));
  const byAmount = new Map<number, CleanLine[]>();
  for (const o of there) byAmount.set(o.amount_cents, [...(byAmount.get(o.amount_cents) ?? []), o]);
  const cands: TransferPair[] = [];
  for (const l of here) {
    for (const o of byAmount.get(-l.amount_cents) ?? []) {
      const d = days(l.posted_date, o.posted_date);
      if (d > MAX_DAYS) continue;
      if (l.resolved_transaction_id && l.resolved_transaction_id === o.resolved_transaction_id) continue; // already one transfer
      const looks = TRANSFERISH.test(normalizeText(l.description)) || TRANSFERISH.test(normalizeText(o.description)) || PAYOUT_BATCH.test(l.description.trim());
      cands.push({ line: l, other: o, days: d, looksLikeTransfer: looks });
    }
  }
  cands.sort((x, y) => Number(y.looksLikeTransfer) - Number(x.looksLikeTransfer) || x.days - y.days);
  const taken = new Set<string>();
  const out: TransferPair[] = [];
  for (const p of cands) {
    if (taken.has(p.line.id) || taken.has(p.other.id)) continue;
    taken.add(p.line.id);
    taken.add(p.other.id);
    out.push(p);
  }
  return out.sort((x, y) => x.line.posted_date.localeCompare(y.line.posted_date));
}

const pairsInput = z.array(z.object({ lineId: uuid, otherLineId: uuid })).min(1, "Choose at least one pair").max(1000);

/** file each pair as one transfer between the two accounts; what either side was before is taken out first */
export async function recordTransfers(db: DbWithTx, companyId: string, raw: z.input<typeof pairsInput>, override: Override = noOverride): Promise<{ recorded: number }> {
  const pairs = pairsInput.parse(raw);
  const all = pairs.flatMap((p) => [p.lineId, p.otherLineId]);
  if (new Set(all).size !== all.length) throw new UserError("A line can only be in one transfer");
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      let recorded = 0;
      for (const p of pairs) {
        await unfile(tx, companyId, p.lineId, override);
        await unfile(tx, companyId, p.otherLineId, override);
        const [a, b] = (await tx.query<{ id: string; account_id: string; account_type: string; amount_cents: number; posted_date: string; description: string; status: string }>(
          `select f.id, bk.account_id, ac.account_type, f.amount_cents, f.posted_date::text as posted_date, f.description, f.status
             from bank_feed_txns f join bank_accounts bk on bk.id = f.bank_account_id join accounts ac on ac.id = bk.account_id
            where f.company_id = $1 and f.id = any($2::uuid[]) order by f.id = $3 desc`,
          [companyId, [p.lineId, p.otherLineId], p.lineId],
        )).rows.map((x) => ({ ...x, amount_cents: Number(x.amount_cents) }));
        if (!a || !b) throw new UserError("One of those lines no longer exists. Refresh the page.");
        if (a.status !== "for_review" || b.status !== "for_review") throw new UserError("One of those lines is excluded. Restore it first.");
        if (a.account_id === b.account_id || a.amount_cents !== -b.amount_cents) throw new UserError("A transfer needs opposite amounts in two different accounts");
        const out = a.amount_cents < 0 ? a : b, into = a.amount_cents < 0 ? b : a;
        const txnId = await createTransfer(within(tx), companyId, {
          fromAccountId: out.account_id, toAccountId: into.account_id, amountCents: Math.abs(a.amount_cents),
          txnDate: out.posted_date, memo: `${out.description} / ${into.description}`.slice(0, 4000),
        }, override);
        await tx.query(
          `update bank_feed_txns set status = 'categorized', resolved_transaction_id = $2, resolution = 'added', suggestion = null, rule_id = null, resolved_by = app_auth.uid(), resolved_at = now(), updated_at = now()
            where id = any($1::uuid[])`,
          [[a.id, b.id], txnId],
        );
        recorded++;
      }
      return { recorded };
    } catch (e) {
      closedOr(e);
    }
  });
}
