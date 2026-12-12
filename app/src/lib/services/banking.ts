import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { applyMapping, detectKind, fingerprintInputs, guessPayee, MAX_STATEMENT_BYTES, normalizeText, parseCsv, parseOfx, type CsvMapping, type StatementLine } from "@/lib/banking/parse";
import { statementFacts } from "@/lib/banking/facts";
import { putFile } from "@/lib/storage/files";
import { UserError } from "./lists";
import { createTransfer, deleteTransaction, type Override } from "./accounting";
import { createExpense, payBills, postPurchase, resolvePurchaseLines, writePurchaseLines } from "./purchases";
import { createPayment, friendlyDbError } from "./transactions";

/**
 * M5 banking from files (S05 S07 S08, F02 F03).
 *
 * A bank line is what the bank says happened. It sits in For review until it's tied to the books:
 *  - Add: make the transaction from it (expense, card charge, deposit, card credit, transfer)
 *  - Match: tie it to transactions already recorded (one, or several that add up, like a deposit)
 *  - Match to an open invoice or bill: make the payment for it, then tie the line to that payment
 *  - Exclude: not for the books (a duplicate, a personal charge)
 * Undo puts it back. Voiding or deleting the transaction anywhere puts it back too (a trigger).
 */

type DbWithTx = Pick<Db, "transaction">;
const noOverride: Override = async () => {};
const uuid = z.string().uuid();
/** run a service that opens its own transaction inside ours, so the line and its posting commit together */
const within = (tx: Queryable): DbWithTx => ({ transaction: (fn) => fn(tx) });

function closedOr(e: unknown): never {
  if (e instanceof UserError) throw e;
  if (String((e as Error)?.message).includes("books are closed")) throw new UserError("That date is in a closed period. Enter the closing password to change it.", "closingPassword");
  friendlyDbError(e);
}

// ---------------------------------------------------------------------------
// accounts (the cards across the top of S05)
// ---------------------------------------------------------------------------

export type BankAccountCard = {
  account_id: string; name: string; account_type: "bank" | "credit_card"; bank_account_id: string | null;
  /** what your books say: money in the account, or owed on the card */
  book_cents: number;
  /** what the bank said on the last statement imported (OFX carries it) */
  bank_cents: number | null; bank_at: string | null;
  for_review: number; last_import: string | null;
  /** fed by a bank connection (Plaid) rather than statement files */
  connected: boolean;
};

export async function bankAccounts(db: Queryable, companyId: string): Promise<BankAccountCard[]> {
  const r = await db.query<BankAccountCard & { net_debit: string }>(
    `select a.id as account_id, a.name, a.account_type, b.id as bank_account_id,
            coalesce((select sum(l.debit_cents - l.credit_cents) from ledger_entries l where l.account_id = a.id), 0)::bigint as net_debit,
            b.bank_balance_cents as bank_cents, b.bank_balance_at::date::text as bank_at,
            (select count(*)::int from bank_feed_txns f where f.bank_account_id = b.id and f.status = 'for_review') as for_review,
            (select max(j.created_at)::date::text from import_jobs j where j.bank_account_id = b.id) as last_import,
            coalesce(b.connection_id is not null, false) as connected
       from accounts a left join bank_accounts b on b.account_id = a.id
      where a.company_id = $1 and a.is_active and a.account_type in ('bank','credit_card')
      order by a.account_type, a.number nulls last, a.name`,
    [companyId],
  );
  return r.rows.map(({ net_debit, ...a }) => ({
    ...a,
    book_cents: a.account_type === "credit_card" ? -Number(net_debit) : Number(net_debit),
    bank_cents: a.bank_cents == null ? null : Number(a.bank_cents),
  }));
}

export async function ensureBankAccount(tx: Queryable, companyId: string, accountId: string): Promise<{ id: string; account_type: string }> {
  const a = (await tx.query<{ name: string; account_type: string }>(`select name, account_type from accounts where id = $1 and company_id = $2 and is_active`, [accountId, companyId])).rows[0];
  if (!a || !["bank", "credit_card"].includes(a.account_type)) throw new UserError("Choose a bank account or credit card", "accountId");
  const r = await tx.query<{ id: string }>(
    `insert into bank_accounts (company_id, account_id, name) values ($1,$2,$3)
     on conflict (account_id) do update set updated_at = bank_accounts.updated_at returning id`,
    [companyId, accountId, a.name],
  );
  return { id: r.rows[0].id, account_type: a.account_type };
}

// ---------------------------------------------------------------------------
// import (S07)
// ---------------------------------------------------------------------------

const mappingSchema = z.object({
  hasHeader: z.boolean(), date: z.number().int().min(0).max(200), description: z.number().int().min(0).max(200),
  amount: z.number().int().min(0).max(200).nullable(), moneyOut: z.number().int().min(0).max(200).nullable(), moneyIn: z.number().int().min(0).max(200).nullable(),
  memo: z.number().int().min(0).max(200).nullable(), dateOrder: z.enum(["MDY", "DMY", "YMD"]), decimalComma: z.boolean(), flipSign: z.boolean(),
}).refine((m) => m.amount != null || m.moneyOut != null || m.moneyIn != null, "Choose the amount column, or the money out and money in columns");

export const importInput = z.object({
  accountId: z.string().uuid("Choose the account this statement is for"),
  fileName: z.string().trim().min(1).max(200),
  text: z.string().min(1, "That file is empty").max(MAX_STATEMENT_BYTES, "That file is larger than 3 MB. Split it into shorter date ranges."),
  mapping: mappingSchema.nullable().optional(),
});

export type ImportResult = { jobId: string; added: number; duplicates: number; errors: { row: number; message: string }[]; autoAdded: number; skippedBefore: number };

/** read the file, skip lines already in the books, and suggest what each new one is */
export async function importStatement(db: DbWithTx, companyId: string, raw: z.input<typeof importInput>): Promise<ImportResult> {
  const input = importInput.parse(raw);
  const kind = detectKind(input.text, input.fileName);
  let parsed;
  if (kind === "ofx") parsed = parseOfx(input.text);
  else {
    if (!input.mapping) throw new UserError("Choose which columns hold the date, description and amount", "mapping");
    parsed = applyMapping(parseCsv(input.text), input.mapping as CsvMapping);
  }
  if (parsed.lines.length === 0) {
    throw new UserError(parsed.errors.length ? `None of the rows could be read. Row ${parsed.errors[0].row}: ${parsed.errors[0].message}.` : "There are no transactions in that file", "mapping");
  }
  if (parsed.lines.length > 5000) throw new UserError("That's more than 5,000 lines. Import a shorter date range.", "mapping");

  const jobId = randomUUID();
  await putFile(`${companyId}/${jobId}`, Buffer.from(input.text, "utf8"), kind === "ofx" ? "application/x-ofx" : "text/csv");
  return db.transaction(async (tx) => {
    try {
      const bank = await ensureBankAccount(tx, companyId, input.accountId);
      await tx.query(
        `insert into import_jobs (id, company_id, kind, bank_account_id, storage_path, file_name, mapping, status, row_count, error_rows, created_by)
         values ($1,$2,'bank_file',$3,$4,$5,$6,'importing',$7,$8,app_auth.uid())`,
        [jobId, companyId, bank.id, `${companyId}/${jobId}`, input.fileName, JSON.stringify(input.mapping ?? { kind }), parsed.lines.length + parsed.errors.length, JSON.stringify(parsed.errors.slice(0, 200))],
      );
      // lines the books already have, whatever file (or format) they came from: same day, amount and text,
      // counted, so a second identical coffee is still new
      const existing = await tx.query<{ k: string; n: number }>(
        `select posted_date::text || '|' || amount_cents || '|' || upper(regexp_replace(trim(description), '\\s+', ' ', 'g')) as k, count(*)::int as n
           from bank_feed_txns where bank_account_id = $1 and posted_date between $2::date and $3::date group by 1`,
        [bank.id, parsed.lines.reduce((m, l) => (l.date < m ? l.date : m), "9999-12-31"), parsed.lines.reduce((m, l) => (l.date > m ? l.date : m), "0000-01-01")],
      );
      const have = new Map(existing.rows.map((r) => [r.k, Number(r.n)]));
      const keys = fingerprintInputs(bank.id, parsed.lines);
      const fresh: { line: StatementLine; externalId: string }[] = [];
      const seenInFile = new Map<string, number>();
      parsed.lines.forEach((l, i) => {
        const k = `${l.date}|${l.amountCents}|${normalizeText(l.description)}`;
        const n = (seenInFile.get(k) ?? 0) + 1;
        seenInFile.set(k, n);
        if (n <= (have.get(k) ?? 0)) return;
        fresh.push({ line: l, externalId: l.bankId ? `fitid:${l.bankId}` : `sha256:${createHash("sha256").update(keys[i]).digest("hex")}` });
      });
      const newIds: string[] = [];
      for (const f of fresh) {
        const r = await tx.query<{ id: string }>(
          `insert into bank_feed_txns (company_id, bank_account_id, external_id, posted_date, amount_cents, description, bank_memo, payee_guess, import_job_id)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (bank_account_id, external_id) do nothing returning id`,
          [companyId, bank.id, f.externalId, f.line.date, f.line.amountCents, f.line.description, f.line.memo, guessPayee(f.line.description), jobId],
        );
        if (r.rows[0]) newIds.push(r.rows[0].id);
      }
      if (parsed.balance) {
        await tx.query(`update bank_accounts set bank_balance_cents = $2, bank_balance_at = coalesce($3::date, current_date)::timestamptz where id = $1`, [bank.id, bank.account_type === "credit_card" ? -parsed.balance.cents : parsed.balance.cents, parsed.balance.date]);
      }
      // remember which account number these files carry, for the next one's check (statement-check.ts)
      const { last4 } = statementFacts(input.text, kind === "csv" ? parseCsv(input.text) : null, (input.mapping ?? null) as CsvMapping | null, parsed);
      if (last4) await tx.query(`update bank_accounts set mask = $2 where id = $1 and connection_id is null`, [bank.id, last4]);
      await tx.query(`update import_jobs set status = 'done', imported_count = $2 where id = $1`, [jobId, newIds.length]);
      const autoAdded = await suggestNewLines(tx, companyId, newIds);
      return { jobId, added: newIds.length, duplicates: parsed.lines.length - newIds.length, errors: parsed.errors, autoAdded, skippedBefore: 0 };
    } catch (e) {
      closedOr(e);
    }
  });
}

/** suggest what each new line is (rules may add some), and revisit lines waiting in other accounts
 * that may be the other side of a transfer, now that both sides exist. Returns how many rules added. */
export async function suggestNewLines(tx: Queryable, companyId: string, newIds: string[]): Promise<number> {
  if (!newIds.length) return 0;
  const autoAdded = await suggestLines(tx, companyId, newIds);
  const twins = await tx.query<{ id: string }>(
    `select distinct o.id from bank_feed_txns o join bank_feed_txns n on n.id = any($2::uuid[])
      where o.company_id = $1 and o.bank_account_id <> n.bank_account_id and o.status = 'for_review'
        and o.amount_cents = -n.amount_cents and abs(o.posted_date - n.posted_date) <= 3
        and (o.suggestion is null or o.suggestion->>'kind' = 'categorize')`,
    [companyId, newIds],
  );
  await suggestLines(tx, companyId, twins.rows.map((r) => r.id));
  return autoAdded;
}

// ---------------------------------------------------------------------------
// rules (S08)
// ---------------------------------------------------------------------------

const condition = z.object({
  field: z.enum(["description", "amount"]),
  op: z.enum(["contains", "not_contains", "is", "starts_with", "equals", "more_than", "less_than"]),
  value: z.string().trim().min(1, "Enter a value").max(200),
}).superRefine((c, ctx) => {
  if (c.field === "amount" && !["equals", "more_than", "less_than"].includes(c.op)) ctx.addIssue({ code: "custom", message: "Amounts can equal, be more than or less than a value", path: ["op"] });
  if (c.field === "description" && !["contains", "not_contains", "is", "starts_with"].includes(c.op)) ctx.addIssue({ code: "custom", message: "Choose how the description should match", path: ["op"] });
  if (c.field === "amount" && !/^\d+(\.\d{1,2})?$/.test(c.value.replace(/[$,]/g, ""))) ctx.addIssue({ code: "custom", message: "Enter an amount like 25.00", path: ["value"] });
});

export const ruleInput = z.object({
  name: z.string().trim().min(1, "Name the rule").max(100, "Keep the name under 100 characters"),
  direction: z.enum(["in", "out"]),
  bankAccountIds: z.array(uuid).max(50).nullable().optional().transform((v) => (v && v.length ? v : null)),
  matchMode: z.enum(["all", "any"]).default("all"),
  conditions: z.array(condition).min(1, "Add at least one condition").max(5, "Up to 5 conditions"),
  action: z.enum(["categorize", "exclude"]).default("categorize"),
  splits: z.array(z.object({ accountId: uuid, percent: z.number().min(0.01).max(100) })).max(10).default([]),
  contactId: uuid.nullable().optional().transform((v) => v ?? null),
  memo: z.string().trim().max(200).optional().nullable().transform((v) => v || null),
  autoConfirm: z.boolean().default(false),
}).superRefine((r, ctx) => {
  if (r.action !== "categorize") return;
  if (r.splits.length === 0) ctx.addIssue({ code: "custom", message: "Choose a category", path: ["splits"] });
  const total = r.splits.reduce((s, x) => s + x.percent, 0);
  if (r.splits.length > 0 && Math.abs(total - 100) > 0.001) ctx.addIssue({ code: "custom", message: `The split adds up to ${+total.toFixed(2)}%. Make it 100%.`, path: ["splits"] });
});
export type RuleInput = z.input<typeof ruleInput>;
type RuleConds = z.output<typeof condition>[];
type RuleActions = { action: "categorize" | "exclude"; splits: { accountId: string; percent: number }[]; contactId: string | null; memo: string | null };

export type RuleRow = {
  id: string; name: string; priority: number; direction: "in" | "out"; bank_account_ids: string[] | null; match_mode: "all" | "any";
  conditions: RuleConds; actions: RuleActions; auto_confirm: boolean; is_active: boolean; applied: number; waiting: number;
};

export async function listRules(db: Queryable, companyId: string): Promise<RuleRow[]> {
  const r = await db.query<RuleRow>(
    `select r.id, r.name, r.priority, r.direction, r.bank_account_ids, r.match_mode, r.conditions, r.actions, r.auto_confirm, r.is_active,
            (select count(*)::int from bank_feed_txns f where f.rule_id = r.id and f.status = 'categorized') as applied,
            (select count(*)::int from bank_feed_txns f where f.rule_id = r.id and f.status = 'for_review') as waiting
       from bank_rules r where r.company_id = $1 order by r.priority, r.name`,
    [companyId],
  );
  return r.rows;
}

export async function getRule(db: Queryable, companyId: string, id: string): Promise<RuleRow | null> {
  return (await listRules(db, companyId)).find((r) => r.id === id) ?? null;
}

async function checkRuleRefs(tx: Queryable, companyId: string, r: z.output<typeof ruleInput>) {
  if (r.splits.length) {
    const a = await tx.query<{ id: string; account_type: string; is_active: boolean }>(`select id, account_type, is_active from accounts where company_id = $1 and id = any($2::uuid[])`, [companyId, r.splits.map((s) => s.accountId)]);
    for (const [i, s] of r.splits.entries()) {
      const acct = a.rows.find((x) => x.id === s.accountId);
      if (!acct || !acct.is_active) throw new UserError("That category no longer exists", `splits.${i}.accountId`);
      if (acct.account_type === "accounts_receivable" || acct.account_type === "accounts_payable") throw new UserError("A/R and A/P can't be a rule's category. Match the line to the invoice or bill instead.", `splits.${i}.accountId`);
    }
  }
  if (r.contactId && !(await tx.query(`select 1 from contacts where id = $1 and company_id = $2`, [r.contactId, companyId])).rows.length) throw new UserError("That payee no longer exists", "contactId");
  if (r.bankAccountIds) {
    const n = await tx.query<{ n: number }>(`select count(*)::int n from accounts where company_id = $1 and id = any($2::uuid[]) and account_type in ('bank','credit_card')`, [companyId, r.bankAccountIds]);
    if (n.rows[0].n !== new Set(r.bankAccountIds).size) throw new UserError("Choose bank or card accounts", "bankAccountIds");
  }
}

/** save a rule, then offer it to every line still waiting for review (auto-confirm rules add them) */
export async function saveRule(db: DbWithTx, companyId: string, id: string | null, raw: RuleInput): Promise<{ id: string; applied: number; autoAdded: number }> {
  const r = ruleInput.parse(raw);
  return db.transaction(async (tx) => {
    try {
      await checkRuleRefs(tx, companyId, r);
      const actions: RuleActions = { action: r.action, splits: r.action === "categorize" ? r.splits : [], contactId: r.contactId, memo: r.memo };
      let ruleId = id;
      if (id) {
        const u = await tx.query(
          `update bank_rules set name = $3, direction = $4, bank_account_ids = $5, match_mode = $6, conditions = $7, actions = $8, auto_confirm = $9, updated_at = now()
            where id = $1 and company_id = $2 returning id`,
          [id, companyId, r.name, r.direction, r.bankAccountIds, r.matchMode, JSON.stringify(r.conditions), JSON.stringify(actions), r.autoConfirm],
        );
        if (!u.rows.length) throw new UserError("That rule no longer exists");
      } else {
        const p = await tx.query<{ p: number }>(`select coalesce(max(priority), 0) + 1 as p from bank_rules where company_id = $1`, [companyId]);
        ruleId = (await tx.query<{ id: string }>(
          `insert into bank_rules (company_id, name, priority, direction, bank_account_ids, match_mode, conditions, actions, auto_confirm) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
          [companyId, r.name, p.rows[0].p, r.direction, r.bankAccountIds, r.matchMode, JSON.stringify(r.conditions), JSON.stringify(actions), r.autoConfirm],
        )).rows[0].id;
      }
      // only the lines this rule can change: ones it fits now, and ones it was suggested for before an
      // edit. Every other line keeps its suggestion, so a big feed (a year of Square sales) saves in seconds
      const saved = (await listRules(tx, companyId)).find((x) => x.id === ruleId)!;
      const waiting = await tx.query<{ id: string; rule_id: string | null }>(`select id, rule_id from bank_feed_txns where company_id = $1 and status = 'for_review'`, [companyId]);
      const hadRule = new Set(waiting.rows.filter((x) => x.rule_id === ruleId).map((x) => x.id));
      const affected = (await loadLines(tx, companyId, waiting.rows.map((x) => x.id))).filter((l) => hadRule.has(l.id) || ruleFits(saved, l)).map((l) => l.id);
      const before = (await tx.query<{ n: number }>(`select count(*)::int n from bank_feed_txns where company_id = $1 and status = 'for_review' and suggestion->>'ruleId' = $2::text`, [companyId, ruleId])).rows[0].n;
      const autoAdded = await suggestLines(tx, companyId, affected);
      const after = (await tx.query<{ n: number }>(`select count(*)::int n from bank_feed_txns where company_id = $1 and (status = 'for_review' and suggestion->>'ruleId' = $2::text or rule_id = $2::uuid)`, [companyId, ruleId])).rows[0].n;
      return { id: ruleId!, applied: Math.max(0, after - (id ? 0 : before)), autoAdded };
    } catch (e) {
      if (String((e as { code?: string })?.code) === "23505") throw new UserError("You already have a rule with that name", "name");
      closedOr(e);
    }
  });
}

export async function deleteRule(db: Queryable, companyId: string, id: string) {
  const r = await db.query(`delete from bank_rules where id = $1 and company_id = $2 returning id`, [id, companyId]);
  if (!r.rows.length) throw new UserError("That rule no longer exists");
  await db.query(`update bank_feed_txns set suggestion = null where company_id = $1 and status = 'for_review' and suggestion->>'ruleId' = $2`, [companyId, id]);
}

export async function setRuleActive(db: Queryable, companyId: string, id: string, active: boolean) {
  const r = await db.query(`update bank_rules set is_active = $3, updated_at = now() where id = $1 and company_id = $2 returning id`, [id, companyId, active]);
  if (!r.rows.length) throw new UserError("That rule no longer exists");
  if (!active) await db.query(`update bank_feed_txns set suggestion = null where company_id = $1 and status = 'for_review' and suggestion->>'ruleId' = $2`, [companyId, id]);
}

/** rules run top to bottom; the first that fits a line wins. Moving swaps with the neighbour. */
export async function moveRule(db: DbWithTx, companyId: string, id: string, dir: "up" | "down") {
  await db.transaction(async (tx) => {
    const rules = (await tx.query<{ id: string; priority: number }>(`select id, priority from bank_rules where company_id = $1 order by priority, name for update`, [companyId])).rows;
    const i = rules.findIndex((r) => r.id === id);
    if (i < 0) throw new UserError("That rule no longer exists");
    const j = dir === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= rules.length) return;
    [rules[i], rules[j]] = [rules[j], rules[i]];
    for (const [k, r] of rules.entries()) await tx.query(`update bank_rules set priority = $2 where id = $1`, [r.id, k + 1]);
  });
}

type Line = { id: string; bank_account_id: string; account_id: string; account_type: string; posted_date: string; amount_cents: number; description: string; bank_memo: string | null; payee_guess: string | null; external_id: string; import_job_id: string | null };

/** "6 Activities": how Square's statement shows a group of card sales paid into the balance */
export const PAYOUT_BATCH = /^\d+ activit(y|ies)$/i;

export function ruleFits(rule: Pick<RuleRow, "direction" | "bank_account_ids" | "match_mode" | "conditions" | "is_active">, line: Pick<Line, "amount_cents" | "description" | "bank_memo" | "account_id">): boolean {
  if (!rule.is_active) return false;
  if ((rule.direction === "in") !== (line.amount_cents > 0)) return false;
  if (rule.bank_account_ids && !rule.bank_account_ids.includes(line.account_id)) return false;
  const text = normalizeText(`${line.description} ${line.bank_memo ?? ""}`);
  const amt = Math.abs(Number(line.amount_cents));
  const test = (c: RuleConds[number]) => {
    if (c.field === "amount") {
      const v = Math.round(Number(c.value.replace(/[$,]/g, "")) * 100);
      return c.op === "equals" ? amt === v : c.op === "more_than" ? amt > v : amt < v;
    }
    const v = normalizeText(c.value);
    const desc = normalizeText(line.description);
    return c.op === "contains" ? text.includes(v) : c.op === "not_contains" ? !text.includes(v) : c.op === "is" ? desc === v : desc.startsWith(v);
  };
  return rule.match_mode === "all" ? rule.conditions.every(test) : rule.conditions.some(test);
}

/** a rule's percentages as cent amounts; the last split takes the rounding */
export function splitCents(total: number, splits: { accountId: string; percent: number }[]) {
  let left = total;
  return splits.map((s, i) => {
    const c = i === splits.length - 1 ? left : Math.round((total * s.percent) / 100);
    left -= c;
    return { accountId: s.accountId, amountCents: c };
  });
}

// ---------------------------------------------------------------------------
// suggestions (the bank.suggest job, run inline after import and after a rule is saved)
// ---------------------------------------------------------------------------

export type Suggestion =
  | { kind: "rule"; ruleId: string; ruleName: string; action: "categorize" | "exclude"; splits: { accountId: string; amountCents: number }[]; contactId: string | null; memo: string | null }
  | { kind: "match"; transactionIds: string[]; label: string }
  | { kind: "open_doc"; docId: string; docType: "invoice" | "bill"; label: string }
  | { kind: "transfer"; accountId: string; label: string }
  | { kind: "categorize"; accountId: string; contactId: string | null; label: string }
  /** the same money is already here, from another file or a feed; accepting excludes this copy */
  | { kind: "duplicate"; lineId: string | null; label: string };

async function loadLines(tx: Queryable, companyId: string, ids: string[]): Promise<Line[]> {
  if (!ids.length) return [];
  const r = await tx.query<Line>(
    `select f.id, f.bank_account_id, b.account_id, a.account_type, f.posted_date::text as posted_date, f.amount_cents, f.description, f.bank_memo, f.payee_guess, f.external_id, f.import_job_id
       from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
      where f.company_id = $1 and f.id = any($2::uuid[])`,
    [companyId, ids],
  );
  return r.rows.map((l) => ({ ...l, amount_cents: Number(l.amount_cents) }));
}

/** transactions on this account, not tied to any bank line yet, whose effect on the account equals the line */
export async function matchCandidates(db: Queryable, companyId: string, line: Pick<Line, "id" | "account_id" | "account_type" | "posted_date" | "amount_cents">, days = 10) {
  // a bank line's sign is the account holder's view; on a card, a charge (-) raises what's owed (a credit entry)
  const r = await db.query<{ id: string; txn_type: string; doc_number: string | null; txn_date: string; contact: string | null; net: string }>(
    `select t.id, t.txn_type, t.doc_number, t.txn_date::text as txn_date, c.display_name as contact, sum(l.debit_cents - l.credit_cents)::bigint as net
       from ledger_entries l join transactions t on t.id = l.transaction_id left join contacts c on c.id = t.contact_id
      where l.company_id = $1 and l.account_id = $2 and t.voided_at is null
        and t.txn_date between $3::date - $5::int and $3::date + $5::int
        -- taken by another line of this same account; a transfer has a line in each of its two accounts
        and not exists (select 1 from bank_feed_matches m join bank_feed_txns f on f.id = m.bank_feed_txn_id join bank_accounts b on b.id = f.bank_account_id
                         where m.transaction_id = t.id and f.status = 'categorized' and b.account_id = $2)
        and not exists (select 1 from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
                         where f.resolved_transaction_id = t.id and f.status = 'categorized' and f.id <> $4 and b.account_id = $2)
      group by t.id, c.display_name
     having sum(l.debit_cents - l.credit_cents) <> 0
      order by abs(t.txn_date - $3::date), t.created_at desc limit 50`,
    [companyId, line.account_id, line.posted_date, line.id, days],
  );
  return r.rows.map((x) => ({ ...x, net: Number(x.net) })).map((x) => ({ ...x, bankCents: x.net })); // debit to bank = money in (+); card: debit = payment/credit (+)
}

async function openDocFor(tx: Queryable, companyId: string, line: Line) {
  const type = line.amount_cents > 0 ? "invoice" : "bill";
  if (line.account_type === "credit_card" && type === "invoice") return null;
  const r = await tx.query<{ id: string; doc_number: string | null; contact: string }>(
    `select t.id, t.doc_number, c.display_name as contact from transactions t join contacts c on c.id = t.contact_id
      where t.company_id = $1 and t.txn_type = $2 and t.voided_at is null and t.balance_cents = $3
        and t.txn_date <= $4::date + 5
      order by (upper(c.display_name) like '%' || upper(split_part($5, ' ', 1)) || '%') desc, coalesce(t.due_date, t.txn_date) limit 1`,
    [companyId, type, Math.abs(line.amount_cents), line.posted_date, line.payee_guess ?? ""],
  );
  return r.rows[0] ? { ...r.rows[0], type } : null;
}

const TYPE_WORD: Record<string, string> = {
  invoice: "Invoice", payment: "Payment", sales_receipt: "Sales receipt", deposit: "Deposit", bill_payment: "Bill payment", expense: "Expense",
  check: "Check", cc_charge: "Card charge", cc_credit: "Card credit", transfer: "Transfer", journal_entry: "Journal entry", bill: "Bill", credit_memo: "Credit memo",
};
/**
 * Is this line money the account already has from another source? A Square statement's payout batch
 * when the Square feed has each sale, or a line from another file or feed with the same amount within
 * 3 days and similar text (a CSV and an OFX of the same month describe things differently).
 */
async function duplicateOf(tx: Queryable, companyId: string, line: Line): Promise<Suggestion | null> {
  if (line.import_job_id && PAYOUT_BATCH.test(line.description.trim())) {
    const feed = await tx.query(`select 1 from bank_feed_txns where bank_account_id = $1 and external_id like 'square:pay:%' and posted_date <= $2::date limit 1`, [line.bank_account_id, line.posted_date]);
    if (feed.rows.length) return { kind: "duplicate", lineId: null, label: "sales the Square feed already has, one by one" };
  }
  if (/^square:(pay|fee|ref|reffee):/.test(line.external_id)) return null;
  const r = await tx.query<{ id: string; description: string; posted_date: string; source: string }>(
    `select o.id, o.description, o.posted_date::text as posted_date, coalesce(j.file_name, case when o.external_id like 'plaid:%' then 'the bank feed' else 'another import' end) as source
       from bank_feed_txns o left join import_jobs j on j.id = o.import_job_id
      where o.company_id = $1 and o.bank_account_id = $2 and o.id <> $3 and o.amount_cents = $4 and abs(o.posted_date - $5::date) <= 3
        and o.status in ('for_review','categorized') and o.import_job_id is distinct from $6::uuid
        and ($6::uuid is not null or o.import_job_id is not null)
        and similarity(o.description, $7) >= 0.4
        -- an earlier upload of the same statement: its copies were already skipped exactly, so a look-alike is real
        and not coalesce(o.import_job_id is not null and j.file_name = (select file_name from import_jobs where id = $6::uuid), false)
        -- same day and same text was already counted by the import (a second identical coffee is real)
        and not (o.posted_date = $5::date and upper(regexp_replace(trim(o.description), '\s+', ' ', 'g')) = $8)
        and not exists (select 1 from bank_feed_txns d where d.suggestion->>'lineId' = o.id::text and d.status = 'for_review')
      order by similarity(o.description, $7) desc, abs(o.posted_date - $5::date) limit 1`,
    [companyId, line.bank_account_id, line.id, line.amount_cents, line.posted_date, line.import_job_id, line.description, normalizeText(line.description)],
  );
  const o = r.rows[0];
  return o ? { kind: "duplicate", lineId: o.id, label: `${o.description} on ${o.posted_date}, from ${o.source}` } : null;
}

/**
 * A Square payout ("6 Activities") into an account the Square feed doesn't fill is sales the feed
 * already counted, arriving from the feed's account: a transfer from it, never income.
 */
async function payoutFromFeed(tx: Queryable, companyId: string, line: Line): Promise<Suggestion | null> {
  if (!line.import_job_id || line.amount_cents <= 0 || !PAYOUT_BATCH.test(line.description.trim())) return null;
  const feed = await tx.query<{ account_id: string; name: string }>(
    `select b.account_id, a.name from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
      where f.company_id = $1 and f.external_id like 'square:pay:%' and f.bank_account_id <> $2 and a.is_active
      group by b.account_id, a.name order by count(*) desc limit 1`,
    [companyId, line.bank_account_id],
  );
  const f = feed.rows[0];
  return f ? { kind: "transfer", accountId: f.account_id, label: `Square payout: transfer from ${f.name}` } : null;
}

const fmt = (c: number) => `$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** work out a suggestion for each line; lines a rule auto-confirms are added. Returns how many were added. */
export async function suggestLines(tx: Queryable, companyId: string, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  const lines = await loadLines(tx, companyId, ids);
  const rules = (await listRules(tx, companyId)).filter((r) => r.is_active);
  let autoAdded = 0;
  for (const line of lines) {
    // a copy of money already here is never filed by a rule: a person decides
    // nor is a Square payout, which is a transfer from the feed's account, whatever a rule says
    let s: Suggestion | null = (await duplicateOf(tx, companyId, line)) ?? (await payoutFromFeed(tx, companyId, line));
    const rule = s ? null : rules.find((r) => ruleFits(r, line));
    if (rule) {
      s = { kind: "rule", ruleId: rule.id, ruleName: rule.name, action: rule.actions.action, splits: splitCents(Math.abs(line.amount_cents), rule.actions.splits), contactId: rule.actions.contactId, memo: rule.actions.memo };
    }
    if (!s) {
      const exact = (await matchCandidates(tx, companyId, line)).find((c) => c.bankCents === line.amount_cents);
      if (exact) s = { kind: "match", transactionIds: [exact.id], label: `${TYPE_WORD[exact.txn_type] ?? exact.txn_type}${exact.doc_number ? ` ${exact.doc_number}` : ""}${exact.contact ? ` · ${exact.contact}` : ""} · ${exact.txn_date}` };
    }
    if (!s) {
      const doc = await openDocFor(tx, companyId, line);
      if (doc) s = { kind: "open_doc", docId: doc.id, docType: doc.type as "invoice" | "bill", label: `${doc.type === "invoice" ? "Invoice" : "Bill"}${doc.doc_number ? ` ${doc.doc_number}` : ""} · ${doc.contact} · ${fmt(line.amount_cents)} open` };
    }
    if (!s) {
      // the other side of a transfer: the opposite amount in another of your accounts within 3 days
      const other = await tx.query<{ account_id: string; name: string }>(
        `select b.account_id, a.name from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
          where f.company_id = $1 and f.bank_account_id <> $2 and f.status = 'for_review' and f.amount_cents = $3 and abs(f.posted_date - $4::date) <= 3 limit 1`,
        [companyId, line.bank_account_id, -line.amount_cents, line.posted_date],
      );
      if (other.rows[0]) s = { kind: "transfer", accountId: other.rows[0].account_id, label: `Transfer ${line.amount_cents < 0 ? "to" : "from"} ${other.rows[0].name}` };
    }
    if (!s && line.payee_guess) {
      // what this payee was filed under last time
      const last = await tx.query<{ account_id: string; name: string; contact_id: string | null }>(
        `select tl.account_id, a.name, t.contact_id from bank_feed_txns f join transactions t on t.id = f.resolved_transaction_id
           join transaction_lines tl on tl.transaction_id = t.id join accounts a on a.id = tl.account_id
          where f.company_id = $1 and f.status = 'categorized' and f.resolution = 'added' and f.payee_guess = $2 and sign(f.amount_cents) = sign($3::bigint) and a.is_active
          order by f.resolved_at desc limit 1`,
        [companyId, line.payee_guess, line.amount_cents],
      );
      if (last.rows[0]) s = { kind: "categorize", accountId: last.rows[0].account_id, contactId: last.rows[0].contact_id, label: last.rows[0].name };
    }
    await tx.query(`update bank_feed_txns set suggestion = $2, rule_id = $3, updated_at = now() where id = $1`, [line.id, s ? JSON.stringify(s) : null, s?.kind === "rule" ? s.ruleId : null]);
    if (s?.kind === "rule" && rules.find((r) => r.id === s.ruleId)?.auto_confirm) {
      try {
        await tx.query("savepoint auto_rule");
        if (s.action === "exclude") await setStatus(tx, companyId, [line.id], "excluded", "for_review");
        else await addLine(tx, companyId, line, { contactId: s.contactId, memo: s.memo, splits: s.splits }, noOverride);
        await tx.query("release savepoint auto_rule");
        autoAdded++;
      } catch {
        // a closed period or a deleted category: leave it as a suggestion for a person to look at
        await tx.query("rollback to savepoint auto_rule");
      }
    }
  }
  return autoAdded;
}

// ---------------------------------------------------------------------------
// the feed (S05)
// ---------------------------------------------------------------------------

export type FeedTab = "for_review" | "categorized" | "excluded";
export type FeedRow = {
  id: string; posted_date: string; amount_cents: number; description: string; bank_memo: string | null; payee_guess: string | null;
  status: FeedTab; suggestion: Suggestion | null; resolution: "added" | "matched" | "created_payment" | null;
  txn_id: string | null; txn_type: string | null; txn_doc: string | null; txn_category: string | null; txn_contact: string | null;
  matched: { id: string; txn_type: string; doc_number: string | null }[]; rule_name: string | null;
};

/** "18", "$18.00", "-1,234.5": what someone types when looking for an amount, in cents; anything else is text */
export function searchCents(q: string | null | undefined): number | null {
  const t = (q ?? "").trim().replace(/^[-+]/, "").replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export async function listFeed(db: Queryable, companyId: string, opts: { accountId: string; tab: FeedTab; q?: string | null; limit?: number }): Promise<FeedRow[]> {
  const r = await db.query<FeedRow>(
    `select f.id, f.posted_date::text as posted_date, f.amount_cents, f.description, f.bank_memo, f.payee_guess, f.status, f.suggestion, f.resolution,
            t.id as txn_id, t.txn_type, t.doc_number as txn_doc, c.display_name as txn_contact, r.name as rule_name,
            (select case when count(*) > 1 then '(split)' else min(a.name) end from transaction_lines tl join accounts a on a.id = tl.account_id where tl.transaction_id = t.id) as txn_category,
            coalesce((select json_agg(json_build_object('id', mt.id, 'txn_type', mt.txn_type, 'doc_number', mt.doc_number) order by mt.txn_date)
                        from bank_feed_matches m join transactions mt on mt.id = m.transaction_id where m.bank_feed_txn_id = f.id), '[]') as matched
       from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
       left join transactions t on t.id = f.resolved_transaction_id
       left join contacts c on c.id = t.contact_id
       left join bank_rules r on r.id = f.rule_id
      where f.company_id = $1 and b.account_id = $2 and f.status = $3
        and ($4::text is null or f.description ilike '%' || $4 || '%' or f.payee_guess ilike '%' || $4 || '%' or abs(f.amount_cents) = $6::bigint)
      order by f.posted_date desc, f.created_at desc limit $5`,
    [companyId, opts.accountId, opts.tab, opts.q?.trim() || null, opts.limit ?? 300, searchCents(opts.q)],
  );
  return r.rows.map((x) => ({ ...x, amount_cents: Number(x.amount_cents) }));
}

async function lockLine(tx: Queryable, companyId: string, id: string, want: FeedTab = "for_review"): Promise<Line> {
  const r = await tx.query<{ status: string }>(`select status from bank_feed_txns where id = $1 and company_id = $2 for update`, [id, companyId]);
  if (!r.rows[0]) throw new UserError("That bank line no longer exists");
  if (r.rows[0].status !== want) throw new UserError(want === "for_review" ? "That line was already reviewed. Refresh to see where it went." : "That line isn't there any more. Refresh the page.");
  return (await loadLines(tx, companyId, [id]))[0];
}

async function resolve(tx: Queryable, id: string, txnId: string | null, resolution: "added" | "matched" | "created_payment") {
  await tx.query(
    `update bank_feed_txns set status = 'categorized', resolved_transaction_id = $2, resolution = $3, resolved_by = app_auth.uid(), resolved_at = now(), updated_at = now() where id = $1`,
    [id, txnId, resolution],
  );
}

export const addInput = z.object({
  contactId: uuid.nullable().optional().transform((v) => v ?? null),
  memo: z.string().trim().max(4000).optional().nullable().transform((v) => v || null),
  splits: z.array(z.object({ accountId: z.string().uuid("Choose a category"), amountCents: z.number().int().positive("Enter an amount"), description: z.string().trim().max(4000).optional().nullable() })).min(1, "Choose a category").max(50),
});

/** make the transaction a line describes. Into another bank or card account, it's a transfer. */
async function addLine(tx: Queryable, companyId: string, line: Line, raw: z.input<typeof addInput>, override: Override): Promise<string> {
  const input = addInput.parse(raw);
  const total = Math.abs(line.amount_cents);
  const sum = input.splits.reduce((s, x) => s + x.amountCents, 0);
  if (sum !== total) throw new UserError(`The split adds up to ${fmt(sum)}, but the bank line is ${fmt(total)}`, "splits");
  const accts = await tx.query<{ id: string; account_type: string }>(`select id, account_type from accounts where company_id = $1 and id = any($2::uuid[]) and is_active`, [companyId, input.splits.map((s) => s.accountId)]);
  const typeOf = (id: string) => accts.rows.find((a) => a.id === id)?.account_type;
  if (input.splits.some((s) => !typeOf(s.accountId))) throw new UserError("That category no longer exists", "splits");
  if (input.splits.some((s) => s.accountId === line.account_id)) throw new UserError("A line can't be categorized to its own account", "splits");
  const isTransfer = input.splits.length === 1 && ["bank", "credit_card"].includes(typeOf(input.splits[0].accountId)!);
  let txnId: string;
  if (isTransfer) {
    const other = input.splits[0].accountId;
    txnId = await createTransfer(within(tx), companyId, {
      fromAccountId: line.amount_cents < 0 ? line.account_id : other, toAccountId: line.amount_cents < 0 ? other : line.account_id,
      amountCents: total, txnDate: line.posted_date, memo: input.memo ?? line.description,
    }, override);
    // the same transfer, seen from the other account's statement, is settled by it too
    const twin = await tx.query<{ id: string }>(
      `select f.id from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
        where f.company_id = $1 and b.account_id = $2 and f.status = 'for_review' and f.amount_cents = $3 and abs(f.posted_date - $4::date) <= 3
        order by abs(f.posted_date - $4::date) limit 1 for update of f`,
      [companyId, other, -line.amount_cents, line.posted_date],
    );
    if (twin.rows[0]) await resolve(tx, twin.rows[0].id, txnId, "added");
  } else if (line.amount_cents < 0) {
    txnId = await createExpense(within(tx), companyId, {
      payeeId: input.contactId, paymentAccountId: line.account_id, txnDate: line.posted_date, privateNote: input.memo ?? line.description,
      lines: input.splits.map((s) => ({ kind: "category" as const, accountId: s.accountId, amountCents: s.amountCents, description: s.description ?? null })),
    }, override);
  } else {
    // money in: a deposit into the bank, or a credit (refund) on a card
    await override(tx);
    if (input.contactId && !(await tx.query(`select 1 from contacts where id = $1 and company_id = $2`, [input.contactId, companyId])).rows.length) throw new UserError("That payee no longer exists", "contactId");
    const lines = await resolvePurchaseLines(tx, companyId, input.splits.map((s) => ({ kind: "category" as const, accountId: s.accountId, amountCents: s.amountCents, description: s.description ?? null, itemId: null, qty: null, rateCents: null })));
    const entries = postPurchase({ creditAccountId: line.account_id, contactId: input.contactId, lines, reverse: true });
    const t = await tx.query<{ id: string }>(
      `insert into transactions (company_id, txn_type, txn_date, contact_id, account_id, subtotal_cents, total_cents, balance_cents, status, private_note, created_by, updated_by)
       values ($1,$2,$3,$4,$5,$6,$6,0,'closed',$7,app_auth.uid(),app_auth.uid()) returning id`,
      [companyId, line.account_type === "credit_card" ? "cc_credit" : "deposit", line.posted_date, input.contactId, line.account_id, total, input.memo ?? line.description],
    );
    txnId = t.rows[0].id;
    await writePurchaseLines(tx, companyId, txnId, line.posted_date, lines, entries);
  }
  await resolve(tx, line.id, txnId, "added");
  return txnId;
}

export async function addFromFeed(db: DbWithTx, companyId: string, lineId: string, raw: z.input<typeof addInput>, override: Override = noOverride): Promise<string> {
  return db.transaction(async (tx) => {
    try {
      const line = await lockLine(tx, companyId, lineId);
      return await addLine(tx, companyId, line, raw, override);
    } catch (e) {
      closedOr(e);
    }
  });
}

export const matchInput = z.union([
  z.object({ transactionIds: z.array(uuid).min(1, "Choose what this line matches").max(50) }),
  z.object({ openDocId: uuid }),
]);

/** tie a line to what's already in the books: transactions that add up to it, or an open invoice or bill (paid by this line) */
export async function matchFromFeed(db: DbWithTx, companyId: string, lineId: string, raw: z.input<typeof matchInput>, override: Override = noOverride): Promise<string | null> {
  const input = matchInput.parse(raw);
  return db.transaction(async (tx) => {
    try {
      const line = await lockLine(tx, companyId, lineId);
      if ("openDocId" in input) {
        const doc = (await tx.query<{ txn_type: string; contact_id: string; balance_cents: number; txn_date: string }>(
          `select txn_type, contact_id, balance_cents, txn_date::text as txn_date from transactions where id = $1 and company_id = $2 and voided_at is null for update`, [input.openDocId, companyId])).rows[0];
        if (!doc || !["invoice", "bill"].includes(doc.txn_type)) throw new UserError("That invoice or bill no longer exists");
        const amount = Math.abs(line.amount_cents);
        if ((doc.txn_type === "invoice") !== (line.amount_cents > 0)) throw new UserError(doc.txn_type === "invoice" ? "Money out can't pay an invoice" : "Money in can't pay a bill");
        if (amount > Number(doc.balance_cents)) throw new UserError(`That's more than the ${fmt(Number(doc.balance_cents))} still open`);
        const date = line.posted_date < doc.txn_date ? doc.txn_date : line.posted_date;
        let paymentId: string;
        if (doc.txn_type === "invoice") {
          if (line.account_type !== "bank") throw new UserError("Customer payments go into a bank account");
          paymentId = await createPayment(within(tx), companyId, { customerId: doc.contact_id, txnDate: date, depositToAccountId: line.account_id, amountCents: amount, applications: [{ invoiceId: input.openDocId, amountCents: amount }], memo: line.description });
        } else {
          const made = await payBills(within(tx), companyId, { paymentAccountId: line.account_id, txnDate: date, bills: [{ billId: input.openDocId, payCents: amount, creditCents: 0 }] }, override);
          paymentId = made[0];
        }
        await tx.query(`insert into bank_feed_matches (company_id, bank_feed_txn_id, transaction_id) values ($1,$2,$3)`, [companyId, line.id, paymentId]);
        await resolve(tx, line.id, paymentId, "created_payment");
        return paymentId;
      }
      const ids = [...new Set(input.transactionIds)];
      const cands = await matchCandidates(tx, companyId, line, 120);
      let sum = 0;
      for (const id of ids) {
        const c = cands.find((x) => x.id === id);
        if (!c) throw new UserError("One of those transactions isn't on this account, or is already matched to another bank line");
        sum += c.bankCents;
      }
      if (sum !== line.amount_cents) throw new UserError(`Those add up to ${sum < 0 ? "-" : ""}${fmt(sum)}, but the bank line is ${line.amount_cents < 0 ? "-" : ""}${fmt(line.amount_cents)}`);
      for (const id of ids) await tx.query(`insert into bank_feed_matches (company_id, bank_feed_txn_id, transaction_id) values ($1,$2,$3)`, [companyId, line.id, id]);
      await resolve(tx, line.id, ids.length === 1 ? ids[0] : null, "matched");
      return ids.length === 1 ? ids[0] : null;
    } catch (e) {
      closedOr(e);
    }
  });
}

async function setStatus(tx: Queryable, companyId: string, ids: string[], to: "excluded" | "for_review", from: FeedTab) {
  const r = await tx.query(
    `update bank_feed_txns set status = $3, updated_at = now(), resolved_by = case when $3 = 'excluded' then app_auth.uid() end, resolved_at = case when $3 = 'excluded' then now() end
      where company_id = $1 and id = any($2::uuid[]) and status = $4 returning id`,
    [companyId, ids, to, from],
  );
  return r.rows.length;
}

export async function excludeLines(db: Queryable, companyId: string, ids: string[]) {
  return setStatus(db, companyId, ids, "excluded", "for_review");
}
export async function restoreLines(db: Queryable, companyId: string, ids: string[]) {
  return setStatus(db, companyId, ids, "for_review", "excluded");
}

/** back to For review. A transaction the line made is deleted; a payment made to match an invoice or bill too. */
export async function undoLine(db: DbWithTx, companyId: string, lineId: string, override: Override = noOverride) {
  await db.transaction(async (tx) => {
    try {
      await lockLine(tx, companyId, lineId, "categorized");
      const f = (await tx.query<{ resolution: string | null; resolved_transaction_id: string | null }>(`select resolution, resolved_transaction_id from bank_feed_txns where id = $1`, [lineId])).rows[0];
      if (f.resolution === "matched" || !f.resolved_transaction_id) {
        await tx.query(`delete from bank_feed_matches where bank_feed_txn_id = $1`, [lineId]);
        await tx.query(`update bank_feed_txns set status = 'for_review', resolved_transaction_id = null, resolution = null, resolved_by = null, resolved_at = null, updated_at = now() where id = $1`, [lineId]);
        return;
      }
      // deleting it sends this line (and a transfer's other side) back to For review, through the trigger
      await deleteTransaction(within(tx), companyId, f.resolved_transaction_id, override);
    } catch (e) {
      closedOr(e);
    }
  });
}

/** take each selected line's suggestion as it stands. Lines with nothing to accept are left alone. */
export async function acceptSuggestions(db: DbWithTx, companyId: string, ids: string[], override: Override = noOverride): Promise<{ done: number; skipped: number; failed: { id: string; message: string }[] }> {
  let done = 0, skipped = 0;
  const failed: { id: string; message: string }[] = [];
  for (const id of [...new Set(ids)].slice(0, 500)) {
    const s = (await db.transaction((tx) => tx.query<{ suggestion: Suggestion | null; status: string }>(`select suggestion, status from bank_feed_txns where id = $1 and company_id = $2`, [id, companyId]))).rows[0];
    if (!s || s.status !== "for_review" || !s.suggestion) { skipped++; continue; }
    const g = s.suggestion;
    try {
      if (g.kind === "match") await matchFromFeed(db, companyId, id, { transactionIds: g.transactionIds }, override);
      else if (g.kind === "open_doc") await matchFromFeed(db, companyId, id, { openDocId: g.docId }, override);
      else if ((g.kind === "rule" && g.action === "exclude") || g.kind === "duplicate") await db.transaction((tx) => excludeLines(tx, companyId, [id]));
      else if (g.kind === "rule") await addFromFeed(db, companyId, id, { contactId: g.contactId, memo: g.memo, splits: g.splits }, override);
      else {
        const amount = await db.transaction((tx) => tx.query<{ a: number }>(`select abs(amount_cents)::bigint a from bank_feed_txns where id = $1`, [id]));
        await addFromFeed(db, companyId, id, { contactId: g.kind === "categorize" ? g.contactId : null, splits: [{ accountId: g.accountId, amountCents: Number(amount.rows[0].a) }] }, override);
      }
      done++;
    } catch (e) {
      failed.push({ id, message: e instanceof UserError ? e.message : "Something went wrong" });
    }
  }
  return { done, skipped, failed };
}

/** what a line could match: transactions already in the books near its date, and open invoices or bills */
export async function matchOptions(db: Queryable, companyId: string, lineId: string) {
  const line = (await loadLines(db, companyId, [lineId]))[0];
  if (!line) return null;
  const txns = (await matchCandidates(db, companyId, line, 60)).filter((c) => Math.sign(c.bankCents) === Math.sign(line.amount_cents));
  const docs = await db.query<{ id: string; txn_type: string; doc_number: string | null; contact: string; balance_cents: number; due_date: string | null }>(
    `select t.id, t.txn_type, t.doc_number, c.display_name as contact, t.balance_cents, t.due_date::text as due_date
       from transactions t join contacts c on c.id = t.contact_id
      where t.company_id = $1 and t.txn_type = $2 and t.voided_at is null and t.balance_cents >= $3
      order by (t.balance_cents = $3) desc, coalesce(t.due_date, t.txn_date) limit 30`,
    [companyId, line.amount_cents > 0 ? "invoice" : "bill", Math.abs(line.amount_cents)],
  );
  return {
    line,
    transactions: txns.map((c) => ({ id: c.id, label: `${TYPE_WORD[c.txn_type] ?? c.txn_type}${c.doc_number ? ` ${c.doc_number}` : ""}`, contact: c.contact, date: c.txn_date, cents: c.bankCents })),
    openDocs: line.account_type === "credit_card" && line.amount_cents > 0 ? [] : docs.rows.map((d) => ({ id: d.id, label: `${d.txn_type === "invoice" ? "Invoice" : "Bill"}${d.doc_number ? ` ${d.doc_number}` : ""}`, contact: d.contact, due: d.due_date, cents: Number(d.balance_cents) })),
  };
}
