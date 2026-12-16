import { TYPE_LABEL } from "@/lib/util/txn-labels";
import { assertVersion } from "./stale";
import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { assertBalanced, toScaled, type Entry } from "@/lib/ledger/post";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { DEBIT_NORMAL, UserError, type AccountType } from "./lists";
import { systemAccountId } from "./company";

type DbWithTx = Pick<Db, "transaction">;
const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
/** cents from the client: whole, non-negative, no bigger than a ledger can sensibly hold */
const cents = z.coerce.number().int("Enter an amount in cents").min(0, "Amounts can't be negative").max(99_999_999_999_99, "That amount is too large");

export const ACCOUNT_TYPES = [
  "bank", "accounts_receivable", "other_current_asset", "fixed_asset", "other_asset",
  "accounts_payable", "credit_card", "other_current_liability", "long_term_liability", "equity",
  "income", "other_income", "cost_of_goods_sold", "expense", "other_expense",
] as const satisfies readonly AccountType[];

/** balance sheet accounts carry a balance over time; the rest are measured by period */
export const BALANCE_SHEET_TYPES = new Set<AccountType>(["bank", "accounts_receivable", "other_current_asset", "fixed_asset", "other_asset", "accounts_payable", "credit_card", "other_current_liability", "long_term_liability", "equity"]);
/** the only places a transfer can move money between */
export const TRANSFER_TYPES = new Set<AccountType>(["bank", "credit_card", "other_current_asset", "other_current_liability", "long_term_liability", "fixed_asset", "other_asset", "equity"]);

/** detail types, written for this app (the second choice on the account form) */
export const DETAIL_TYPES: Record<AccountType, string[]> = {
  bank: ["Checking", "Savings", "Money market", "Cash on hand", "Trust account"],
  accounts_receivable: ["Accounts receivable"],
  other_current_asset: ["Prepaid expenses", "Inventory", "Loans to others", "Employee advances", "Undeposited funds", "Other current asset"],
  fixed_asset: ["Vehicles", "Machinery and equipment", "Furniture and fixtures", "Buildings", "Land", "Computers", "Accumulated depreciation", "Other fixed asset"],
  other_asset: ["Security deposits", "Intangible assets", "Accumulated amortization", "Other long-term asset"],
  accounts_payable: ["Accounts payable"],
  credit_card: ["Credit card"],
  other_current_liability: ["Sales tax payable", "Payroll liabilities", "Short-term loan", "Customer deposits", "Other current liability"],
  long_term_liability: ["Notes payable", "Shareholder loan", "Other long-term liability"],
  equity: ["Owner's equity", "Owner contributions", "Owner draws", "Opening balance equity", "Retained earnings", "Common stock"],
  income: ["Service income", "Sales of products", "Discounts given", "Other primary income"],
  other_income: ["Interest earned", "Dividend income", "Gain on sale of assets", "Other income"],
  cost_of_goods_sold: ["Supplies and materials", "Cost of labor", "Shipping and delivery", "Other cost of sales"],
  expense: ["Advertising", "Bank charges", "Insurance", "Legal and professional fees", "Meals", "Office expenses", "Rent", "Repairs and maintenance", "Software and subscriptions", "Travel", "Utilities", "Payroll expenses", "Other business expenses"],
  other_expense: ["Depreciation", "Amortization", "Penalties and fines", "Other expense"],
};

const CLOSED_MSG = "That date is in a closed period. Enter the closing password to change it.";

/** turn database rule violations into messages a form can show */
export function friendlyAccountingError(e: unknown): never {
  if (e instanceof UserError) throw e;
  const msg = String((e as Error)?.message ?? e);
  if (msg.includes("books are closed")) throw new UserError(CLOSED_MSG, "closingPassword");
  if (msg.includes("is reconciled")) throw new UserError("This transaction is reconciled. Undo the reconciliation before changing it.");
  if (msg.includes("accounts_number_unique")) throw new UserError("Another account already uses that number", "number");
  if (msg.includes("accounts_company_id_parent_id_name_key")) throw new UserError("Another account at this level already has that name", "name");
  if (msg.includes("transactions_doc_number_unique")) throw new UserError("That number is already used", "docNumber");
  if (msg.includes("out of balance")) throw new UserError("Debits and credits must be equal");
  throw e;
}

// ---------------------------------------------------------------------------
// closing date (S43 Advanced, F13)
// ---------------------------------------------------------------------------

/**
 * Checks the closing password with the owner connection (the secret is never readable by users),
 * then returns a function that, run first inside the user's transaction, lets this one transaction
 * write into the closed period. The audit trigger marks every row it touches as an override.
 */
export async function closingOverride(base: Queryable, companyId: string, password: string | null | undefined) {
  if (!password) return async (_tx: Queryable) => {};
  const r = await base.query<{ closing_password_hash: string | null }>(`select closing_password_hash from company_secrets where company_id = $1`, [companyId]);
  const hash = r.rows[0]?.closing_password_hash;
  // no password set: the closing date alone applies, so say how to get in instead of failing again
  if (!hash) throw new UserError("These books were closed without a password, so no password will open them. An admin can reopen them in Settings → Close the books, make the change, then close them again.", "closingPassword");
  if (!(await verifyPassword(password, hash))) throw new UserError("That closing password isn't right", "closingPassword");
  return async (tx: Queryable) => { await tx.query(`select set_config('app.closing_override', 'on', true)`); };
}
export type Override = Awaited<ReturnType<typeof closingOverride>>;
const noOverride: Override = async () => {};

export const closingInput = z.object({
  closingDate: isoDate.nullable(),
  /** a new password; empty keeps the current one */
  password: z.string().max(200).optional(),
});

/** admin only (the action checks the role; RLS lets only admins update the company) */
export async function setClosing(user: Db, base: Queryable, companyId: string, raw: z.input<typeof closingInput>) {
  const input = closingInput.parse(raw);
  const pw = input.password?.trim();
  if (pw && pw.length < 6) throw new UserError("Use at least 6 characters", "password");
  const r = await user.query(`update companies set closing_date = $2 where id = $1 returning id`, [companyId, input.closingDate]);
  if (r.rows.length === 0) throw new UserError("Only an admin can close the books");
  if (input.closingDate === null) {
    await base.query(`update company_secrets set closing_password_hash = null, updated_at = now() where company_id = $1`, [companyId]);
  } else if (pw) {
    await base.query(
      `insert into company_secrets (company_id, closing_password_hash) values ($1, $2)
       on conflict (company_id) do update set closing_password_hash = excluded.closing_password_hash, updated_at = now()`,
      [companyId, await hashPassword(pw)],
    );
  }
}

export async function hasClosingPassword(base: Queryable, companyId: string): Promise<boolean> {
  const r = await base.query(`select 1 from company_secrets where company_id = $1 and closing_password_hash is not null`, [companyId]);
  return r.rows.length > 0;
}

// ---------------------------------------------------------------------------
// accounts (S14)
// ---------------------------------------------------------------------------

export const accountInput = z.object({
  name: z.string().trim().min(1, "Enter a name").max(100, "Keep it under 100 characters"),
  number: z.string().trim().max(20, "Keep it under 20 characters").regex(/^[0-9A-Za-z.\-]*$/, "Use letters, numbers, dots or dashes").optional().transform((v) => v || null),
  accountType: z.enum(ACCOUNT_TYPES, { message: "Choose an account type" }),
  detailType: z.string().trim().min(1, "Choose a detail type").max(60),
  parentId: uuid.nullable().optional().transform((v) => v ?? null),
  description: z.string().trim().max(500).optional().transform((v) => v || null),
  openingBalanceCents: z.coerce.number().int().min(-99_999_999_999_99).max(99_999_999_999_99).optional().default(0),
  openingDate: isoDate.optional(),
});
export type AccountInput = z.input<typeof accountInput>;

async function checkParent(tx: Queryable, companyId: string, parentId: string | null, type: AccountType, selfId?: string) {
  if (!parentId) return;
  if (parentId === selfId) throw new UserError("An account can't be its own parent", "parentId");
  const p = await tx.query<{ account_type: AccountType; is_active: boolean; parent_id: string | null }>(`select account_type, is_active, parent_id from accounts where id = $1 and company_id = $2`, [parentId, companyId]);
  const parent = p.rows[0];
  if (!parent) throw new UserError("Choose a parent account", "parentId");
  if (parent.account_type !== type) throw new UserError("A sub-account must be the same type as its parent", "parentId");
  if (!parent.is_active) throw new UserError("That parent account is inactive", "parentId");
  // no cycles: walk up from the parent
  let cur = parent.parent_id;
  for (let i = 0; cur && i < 20; i++) {
    if (cur === selfId) throw new UserError("That would put the account under itself", "parentId");
    cur = (await tx.query<{ parent_id: string | null }>(`select parent_id from accounts where id = $1`, [cur])).rows[0]?.parent_id ?? null;
  }
}

export async function createAccount(db: DbWithTx, companyId: string, raw: AccountInput, override: Override = noOverride): Promise<string> {
  const input = accountInput.parse(raw);
  const opening = input.openingBalanceCents;
  if (opening !== 0 && !BALANCE_SHEET_TYPES.has(input.accountType)) throw new UserError("Only balance sheet accounts take an opening balance", "openingBalanceCents");
  if (opening !== 0 && input.accountType === "accounts_receivable") throw new UserError("Enter what customers owe as open invoices instead", "openingBalanceCents");
  if (opening !== 0 && input.accountType === "accounts_payable") throw new UserError("Enter what you owe vendors as open bills instead", "openingBalanceCents");
  if (opening !== 0 && !input.openingDate) throw new UserError("Enter the date of the opening balance", "openingDate");
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      await checkParent(tx, companyId, input.parentId, input.accountType);
      const r = await tx.query<{ id: string }>(
        `insert into accounts (company_id, parent_id, name, number, account_type, detail_type, description)
         values ($1,$2,$3,$4,$5,$6,$7) returning id`,
        [companyId, input.parentId, input.name, input.number, input.accountType, input.detailType, input.description],
      );
      const id = r.rows[0].id;
      if (opening !== 0) await postOpeningBalance(tx, companyId, id, input.accountType, opening, input.openingDate!);
      return id;
    } catch (e) {
      friendlyAccountingError(e);
    }
  });
}

/** an opening balance is a journal entry against Opening balance equity, as of a date */
async function postOpeningBalance(tx: Queryable, companyId: string, accountId: string, type: AccountType, amount: number, date: string) {
  const obe = await systemAccountId(tx, companyId, "opening_balance_equity");
  // amount is in the account's normal direction: a positive bank balance is a debit, a positive loan a credit
  const debitSide = DEBIT_NORMAL.has(type) === amount > 0;
  const abs = Math.abs(amount);
  const entries: Entry[] = [
    { accountId, debitCents: debitSide ? abs : 0, creditCents: debitSide ? 0 : abs, memo: "Opening balance" },
    { accountId: obe, debitCents: debitSide ? 0 : abs, creditCents: debitSide ? abs : 0, memo: "Opening balance" },
  ];
  assertBalanced(entries);
  const t = await tx.query<{ id: string }>(
    `insert into transactions (company_id, txn_type, txn_date, total_cents, status, private_note, created_by, updated_by)
     values ($1,'journal_entry',$2,$3,'closed','Opening balance',app_auth.uid(),app_auth.uid()) returning id`,
    [companyId, date, abs],
  );
  await writeJournal(tx, companyId, t.rows[0].id, date, entries.map((e) => ({ ...e, description: "Opening balance" })));
}

export const accountUpdate = accountInput.omit({ openingBalanceCents: true, openingDate: true });

export async function updateAccount(db: DbWithTx, companyId: string, id: string, raw: z.input<typeof accountUpdate>) {
  const input = accountUpdate.parse(raw);
  await db.transaction(async (tx) => {
    try {
      const cur = (await tx.query<{ account_type: AccountType; system_role: string | null; used: boolean }>(
        `select account_type, system_role, exists(select 1 from ledger_entries where account_id = a.id) as used from accounts a where id = $1 and company_id = $2`,
        [id, companyId],
      )).rows[0];
      if (!cur) throw new UserError("That account no longer exists");
      if (cur.account_type !== input.accountType) {
        if (cur.system_role) throw new UserError("This built-in account's type can't change", "accountType");
        if (cur.used) throw new UserError("This account has transactions, so its type can't change. Make a new account and move them.", "accountType");
        if ((await tx.query(`select 1 from accounts where parent_id = $1`, [id])).rows.length) throw new UserError("Move its sub-accounts first: they must share its type", "accountType");
      }
      await checkParent(tx, companyId, input.parentId, input.accountType, id);
      await tx.query(
        `update accounts set name = $3, number = $4, account_type = $5, detail_type = $6, parent_id = $7, description = $8 where id = $1 and company_id = $2`,
        [id, companyId, input.name, input.number, input.accountType, input.detailType, input.parentId, input.description],
      );
    } catch (e) {
      friendlyAccountingError(e);
    }
  });
}

/** inactive accounts drop out of pickers; their history stays in every report */
export async function setAccountActive(db: DbWithTx, companyId: string, id: string, active: boolean) {
  await db.transaction(async (tx) => {
    const a = (await tx.query<{ system_role: string | null; account_type: AccountType; parent_id: string | null; net: number }>(
      `select a.system_role, a.account_type, a.parent_id, coalesce((select sum(debit_cents - credit_cents) from ledger_entries where account_id = a.id), 0)::bigint as net
         from accounts a where id = $1 and company_id = $2`,
      [id, companyId],
    )).rows[0];
    if (!a) throw new UserError("That account no longer exists");
    if (!active) {
      if (a.system_role) throw new UserError("Built-in accounts can't be made inactive");
      if (BALANCE_SHEET_TYPES.has(a.account_type) && Number(a.net) !== 0) throw new UserError("This account still has a balance. Move it to another account first, then make this one inactive.");
      if ((await tx.query(`select 1 from accounts where parent_id = $1 and is_active`, [id])).rows.length) throw new UserError("Make its sub-accounts inactive first");
    } else if (a.parent_id) {
      const p = await tx.query<{ is_active: boolean }>(`select is_active from accounts where id = $1`, [a.parent_id]);
      if (!p.rows[0]?.is_active) throw new UserError("Make its parent account active first");
    }
    await tx.query(`update accounts set is_active = $3 where id = $1 and company_id = $2`, [id, companyId, active]);
  });
}

export type AccountDetail = {
  id: string; name: string; number: string | null; account_type: AccountType; detail_type: string; parent_id: string | null;
  description: string | null; system_role: string | null; is_active: boolean; used: boolean;
};
export async function getAccount(db: Queryable, companyId: string, id: string): Promise<AccountDetail | null> {
  const r = await db.query<AccountDetail>(
    `select id, name, number, account_type, detail_type, parent_id, description, system_role, is_active,
            exists(select 1 from ledger_entries where account_id = a.id) as used
       from accounts a where id = $1 and company_id = $2`,
    [id, companyId],
  );
  return r.rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// account register (S15)
// ---------------------------------------------------------------------------

export type RegisterRow = {
  transaction_id: string; txn_type: string; doc_number: string | null; txn_date: string; contact: string | null;
  memo: string | null; other_account: string | null; increase_cents: number; decrease_cents: number; balance_cents: number;
  cleared: "cleared" | "reconciled" | null; voided: boolean;
};

/**
 * Every line one account posted, oldest first, with a running balance in the account's normal
 * direction (a bank goes up with deposits, a loan goes up when you borrow). `from` starts the list
 * part way through without changing the balances.
 */
export async function accountRegister(db: Queryable, companyId: string, accountId: string, opts: { from?: string; to?: string } = {}) {
  const acct = await getAccount(db, companyId, accountId);
  if (!acct) return null;
  const sign = DEBIT_NORMAL.has(acct.account_type) ? 1 : -1;
  const start = await db.query<{ net: number }>(
    `select coalesce(sum(debit_cents - credit_cents), 0)::bigint as net from ledger_entries where account_id = $1 and company_id = $2 and $3::date is not null and txn_date < $3::date`,
    [accountId, companyId, opts.from ?? null],
  );
  const r = await db.query<{ transaction_id: string; txn_type: string; doc_number: string | null; txn_date: string; contact: string | null; memo: string | null;
    debit: number; credit: number; others: string[] | null; cleared: "cleared" | "reconciled" | null; voided: boolean }>(
    `select t.id as transaction_id, t.txn_type, t.doc_number, l.txn_date::text as txn_date, c.display_name as contact,
            coalesce(l.memo, t.private_note) as memo,
            sum(l.debit_cents)::bigint as debit, sum(l.credit_cents)::bigint as credit,
            (select array_agg(distinct a2.name) from ledger_entries o join accounts a2 on a2.id = o.account_id
              where o.transaction_id = t.id and o.account_id <> $1) as others,
            (select ci.status from cleared_items ci where ci.transaction_id = t.id and ci.account_id = $1) as cleared,
            t.voided_at is not null as voided
       from ledger_entries l
       join transactions t on t.id = l.transaction_id
       left join contacts c on c.id = coalesce(l.contact_id, t.contact_id)
      where l.account_id = $1 and l.company_id = $2
        and ($3::date is null or l.txn_date >= $3::date) and ($4::date is null or l.txn_date <= $4::date)
      group by t.id, l.txn_date, c.display_name, coalesce(l.memo, t.private_note)
      order by l.txn_date, t.created_at, t.id`,
    [accountId, companyId, opts.from ?? null, opts.to ?? null],
  );
  let bal = sign * Number(start.rows[0].net);
  const opening = bal;
  const rows: RegisterRow[] = r.rows.map((x) => {
    const change = sign * (Number(x.debit) - Number(x.credit));
    bal += change;
    return {
      transaction_id: x.transaction_id, txn_type: x.txn_type, doc_number: x.doc_number, txn_date: x.txn_date, contact: x.contact, memo: x.memo,
      other_account: !x.others || x.others.length === 0 ? null : x.others.length === 1 ? x.others[0] : "Split",
      increase_cents: Math.max(change, 0), decrease_cents: Math.max(-change, 0), balance_cents: bal, cleared: x.cleared, voided: x.voided,
    };
  });
  return { account: acct, opening, rows, ending: bal };
}

// ---------------------------------------------------------------------------
// journal entry (S35, F12) and transfer (S36)
// ---------------------------------------------------------------------------

async function writeJournal(tx: Queryable, companyId: string, txnId: string, date: string, lines: (Entry & { description?: string | null })[]) {
  let n = 0;
  for (const l of lines) {
    n++;
    const side = l.debitCents > 0 ? "debit" : "credit";
    const amt = l.debitCents > 0 ? l.debitCents : l.creditCents;
    const tl = await tx.query<{ id: string }>(
      `insert into transaction_lines (company_id, transaction_id, line_no, line_kind, account_id, description, amount_cents, side, contact_id)
       values ($1,$2,$3,'journal',$4,$5,$6,$7,$8) returning id`,
      [companyId, txnId, n, l.accountId, l.description ?? null, amt, side, l.contactId ?? null],
    );
    await tx.query(
      `insert into ledger_entries (company_id, transaction_id, transaction_line_id, account_id, txn_date, debit_cents, credit_cents, contact_id, memo)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [companyId, txnId, tl.rows[0].id, l.accountId, date, l.debitCents, l.creditCents, l.contactId ?? null, l.description ?? l.memo ?? null],
    );
  }
}

const jeLine = z.object({
  accountId: uuid.nullable().optional(),
  debitCents: cents.optional().default(0),
  creditCents: cents.optional().default(0),
  description: z.string().trim().max(1000).optional().transform((v) => v || null),
  contactId: uuid.nullable().optional().transform((v) => v ?? null),
});
export const journalInput = z.object({
  txnDate: isoDate,
  docNumber: z.string().trim().max(21).optional().transform((v) => v || null),
  memo: z.string().trim().max(4000).optional().transform((v) => v || null),
  isAdjusting: z.boolean().optional().default(false),
  lines: z.array(jeLine).max(500, "That's too many lines for one entry"),
});
export type JournalInput = z.input<typeof journalInput>;

/** the lines that count, checked on their own: an account and one side each, at least two, balanced */
function journalLines(input: z.output<typeof journalInput>) {
  // blank rows (no account, no amount) are the form's spare lines: ignore them
  const lines = input.lines.filter((l) => l.accountId || l.debitCents || l.creditCents);
  lines.forEach((l, i) => {
    if (!l.accountId) throw new UserError(`Line ${i + 1}: choose an account`, `lines.${i}.accountId`);
    if (l.debitCents && l.creditCents) throw new UserError(`Line ${i + 1}: enter a debit or a credit, not both`, `lines.${i}.debitCents`);
    if (!l.debitCents && !l.creditCents) throw new UserError(`Line ${i + 1}: enter an amount`, `lines.${i}.debitCents`);
  });
  if (lines.length < 2) throw new UserError("A journal entry needs at least two lines");
  const dr = lines.reduce((s, l) => s + l.debitCents, 0);
  const cr = lines.reduce((s, l) => s + l.creditCents, 0);
  if (dr !== cr) throw new UserError(`Debits and credits must be equal. They're off by ${((Math.abs(dr - cr)) / 100).toFixed(2)}.`);
  return { lines, dr };
}

/** the accounts and names on the lines exist in these books; money owed says who owes it */
async function checkJournalAccounts(tx: Queryable, companyId: string, lines: ReturnType<typeof journalLines>["lines"], keep: Set<string> = new Set()) {
  const ids = [...new Set(lines.map((l) => l.accountId!))];
  const accts = await tx.query<{ id: string; account_type: AccountType; is_active: boolean }>(`select id, account_type, is_active from accounts where company_id = $1 and id = any($2::uuid[])`, [companyId, ids]);
  const byId = new Map(accts.rows.map((a) => [a.id, a]));
  lines.forEach((l, i) => {
    const a = byId.get(l.accountId!);
    if (!a) throw new UserError(`Line ${i + 1}: choose an account`, `lines.${i}.accountId`);
    // an account made inactive since stays usable on the entry that already had it
    if (!a.is_active && !keep.has(a.id)) throw new UserError(`Line ${i + 1}: that account is inactive`, `lines.${i}.accountId`);
    // money owed must say who owes it, or the customer and vendor balances stop adding up
    if ((a.account_type === "accounts_receivable" || a.account_type === "accounts_payable") && !l.contactId) {
      throw new UserError(`Line ${i + 1}: lines on ${a.account_type === "accounts_receivable" ? "Accounts receivable" : "Accounts payable"} need a name`, `lines.${i}.contactId`);
    }
  });
  if (lines.some((l) => l.contactId)) {
    const cids = [...new Set(lines.filter((l) => l.contactId).map((l) => l.contactId!))];
    const ok = await tx.query(`select id from contacts where company_id = $1 and id = any($2::uuid[])`, [companyId, cids]);
    if (ok.rows.length !== cids.length) throw new UserError("Choose a name from the list");
  }
}

export async function createJournalEntry(db: DbWithTx, companyId: string, raw: JournalInput, override: Override = noOverride): Promise<string> {
  const input = journalInput.parse(raw);
  const { lines, dr } = journalLines(input);
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      await checkJournalAccounts(tx, companyId, lines);
      const docNumber = input.docNumber ?? (await tx.query<{ n: string }>(`select next_doc_number($1, 'journal_entry') as n`, [companyId])).rows[0].n;
      const t = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, doc_number, txn_date, total_cents, status, is_adjusting, private_note, created_by, updated_by)
         values ($1,'journal_entry',$2,$3,$4,'closed',$5,$6,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, docNumber, input.txnDate, dr, input.isAdjusting, input.memo],
      );
      const entries = assertBalanced(lines.map((l) => ({ accountId: l.accountId!, debitCents: l.debitCents, creditCents: l.creditCents, contactId: l.contactId, memo: l.description })));
      await writeJournal(tx, companyId, t.rows[0].id, input.txnDate, entries.map((e, i) => ({ ...e, description: lines[i].description })));
      return t.rows[0].id;
    } catch (e) {
      friendlyAccountingError(e);
    }
  });
}

/** a saved entry or transfer, locked; and which of its accounts a bank statement already vouches for */
async function lockedForEdit(tx: Queryable, companyId: string, id: string, type: "journal_entry" | "transfer") {
  const t = (await tx.query<{ voided_at: string | null; txn_date: string; doc_number: string | null; total_cents: string; account_id: string | null; to_account_id: string | null; reconciled: boolean }>(
    `select voided_at, txn_date::text as txn_date, doc_number, total_cents, account_id, to_account_id,
            exists (select 1 from cleared_items c where c.transaction_id = t.id and c.status = 'reconciled') as reconciled
       from transactions t where id = $1 and company_id = $2 and txn_type = $3 for update`,
    [id, companyId, type],
  )).rows[0];
  if (!t) throw new UserError("That no longer exists");
  if (t.voided_at) throw new UserError("A void transaction can't be changed");
  // accounts whose side of this is fixed: reconciled on them, or a bank line on them filed or matched to it
  const fixed = await tx.query<{ account_id: string; name: string; why: "reconciled" | "bank"; net: string }>(
    `select a.id as account_id, a.name, k.why,
            coalesce((select sum(l.debit_cents - l.credit_cents) from ledger_entries l where l.transaction_id = $1 and l.account_id = a.id), 0)::bigint as net
       from (select c.account_id, 'reconciled' as why from cleared_items c where c.transaction_id = $1 and c.status = 'reconciled'
             union
             select b.account_id, 'bank' from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
              where f.company_id = $2 and (f.resolved_transaction_id = $1 or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = f.id and m.transaction_id = $1))) k
       join accounts a on a.id = k.account_id`,
    [id, companyId],
  );
  return { ...t, total_cents: Number(t.total_cents), fixed: fixed.rows.map((f) => ({ ...f, net: Number(f.net) })) };
}

/** for an edit form: which accounts of a saved entry or transfer a statement vouches for, and why */
export type EditLock = { account_id: string; account: string; why: "reconciled" | "bank" };
export async function editLocks(db: Queryable, companyId: string, id: string): Promise<EditLock[]> {
  const r = await db.query<EditLock>(
    `select a.id as account_id, a.name as account, k.why
       from (select c.account_id, 'reconciled' as why from cleared_items c where c.transaction_id = $1 and c.status = 'reconciled'
             union
             select b.account_id, 'bank' from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
              where f.company_id = $2 and (f.resolved_transaction_id = $1 or exists (select 1 from bank_feed_matches m where m.bank_feed_txn_id = f.id and m.transaction_id = $1))) k
       join accounts a on a.id = k.account_id order by k.why desc, a.name`,
    [id, companyId],
  );
  return r.rows;
}

/** words for what a statement vouches for: "Checking (reconciled) and Savings (from a bank line)" */
export function lockList(locks: Pick<EditLock, "account" | "why">[]) {
  const parts = locks.map((l) => `${l.account} (${l.why === "reconciled" ? "reconciled" : "from a bank line"})`);
  return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

const FIXED_WHY = { reconciled: "it's reconciled", bank: "it matches a line on that account's bank statement" } as const;

/**
 * change a saved journal entry: its lines and postings are rewritten in one transaction. What a
 * statement already vouches for stays true: the lines on a reconciled account, or on the account of a
 * bank line it was filed or matched from, must still add up to what they did (and a reconciled entry
 * keeps its date). A closed period needs the closing password, for the old date and the new.
 */
export async function updateJournalEntry(db: DbWithTx, companyId: string, id: string, raw: JournalInput, override: Override = noOverride, version?: number | null): Promise<void> {
  const input = journalInput.parse(raw);
  const { lines, dr } = journalLines(input);
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      await assertVersion(tx, companyId, id, version);
      const cur = await lockedForEdit(tx, companyId, id, "journal_entry");
      const had = new Set((await tx.query<{ account_id: string }>(`select account_id from ledger_entries where transaction_id = $1`, [id])).rows.map((r) => r.account_id));
      await checkJournalAccounts(tx, companyId, lines, had);
      for (const f of cur.fixed) {
        const net = lines.filter((l) => l.accountId === f.account_id).reduce((s, l) => s + l.debitCents - l.creditCents, 0);
        if (net !== f.net) {
          const side = f.net >= 0 ? "debits" : "credits";
          throw new UserError(`The lines on ${f.name} must still come to ${(Math.abs(f.net) / 100).toFixed(2)} in ${side}, because ${FIXED_WHY[f.why]}. You can change the other lines, names and descriptions.`, "lines");
        }
      }
      if (cur.fixed.some((f) => f.why === "reconciled") && input.txnDate !== cur.txn_date) throw new UserError("This entry is reconciled, so its date stays as it was. Undo the reconciliation first to change it.", "txnDate");
      const docNumber = input.docNumber ?? cur.doc_number;
      await tx.query(`delete from ledger_entries where transaction_id = $1`, [id]);
      await tx.query(`delete from transaction_lines where transaction_id = $1`, [id]);
      await tx.query(
        `update transactions set doc_number = $3, txn_date = $4, total_cents = $5, is_adjusting = $6, private_note = $7, version = version + 1, updated_by = app_auth.uid()
          where id = $1 and company_id = $2`,
        [id, companyId, docNumber, input.txnDate, dr, input.isAdjusting, input.memo],
      );
      const entries = assertBalanced(lines.map((l) => ({ accountId: l.accountId!, debitCents: l.debitCents, creditCents: l.creditCents, contactId: l.contactId, memo: l.description })));
      await writeJournal(tx, companyId, id, input.txnDate, entries.map((e, i) => ({ ...e, description: lines[i].description })));
    } catch (e) {
      if (!(e instanceof UserError) && String((e as Error)?.message).includes("is reconciled")) throw new UserError("This entry is reconciled, so its date and total stay as they were. You can move amounts between its other lines and change names and descriptions, or undo the reconciliation first.");
      friendlyAccountingError(e);
    }
  });
}

export const transferInput = z.object({
  fromAccountId: uuid,
  toAccountId: uuid,
  amountCents: cents.refine((v) => v > 0, "Enter an amount"),
  txnDate: isoDate,
  memo: z.string().trim().max(4000).optional().transform((v) => v || null),
});
export type TransferInput = z.input<typeof transferInput>;

export async function createTransfer(db: DbWithTx, companyId: string, raw: TransferInput, override: Override = noOverride): Promise<string> {
  const input = transferInput.parse(raw);
  if (input.fromAccountId === input.toAccountId) throw new UserError("Choose two different accounts", "toAccountId");
  return db.transaction(async (tx) => {
    try {
      await override(tx);
      const r = await tx.query<{ id: string; account_type: AccountType; is_active: boolean }>(`select id, account_type, is_active from accounts where company_id = $1 and id = any($2::uuid[])`, [companyId, [input.fromAccountId, input.toAccountId]]);
      for (const [id, field] of [[input.fromAccountId, "fromAccountId"], [input.toAccountId, "toAccountId"]] as const) {
        const a = r.rows.find((x) => x.id === id);
        if (!a || !a.is_active || !TRANSFER_TYPES.has(a.account_type)) throw new UserError("Choose a bank, card, asset, liability or equity account", field);
      }
      const t = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, txn_date, account_id, to_account_id, total_cents, status, private_note, created_by, updated_by)
         values ($1,'transfer',$2,$3,$4,$5,'closed',$6,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, input.txnDate, input.fromAccountId, input.toAccountId, input.amountCents, input.memo],
      );
      const id = t.rows[0].id;
      for (const [acct, dr, cr] of [[input.toAccountId, input.amountCents, 0], [input.fromAccountId, 0, input.amountCents]] as const) {
        await tx.query(
          `insert into ledger_entries (company_id, transaction_id, account_id, txn_date, debit_cents, credit_cents, memo) values ($1,$2,$3,$4,$5,$6,$7)`,
          [companyId, id, acct, input.txnDate, dr, cr, input.memo],
        );
      }
      return id;
    } catch (e) {
      friendlyAccountingError(e);
    }
  });
}

/**
 * change a saved transfer. A transfer filed from a bank line keeps its amount and the accounts its
 * bank lines are on; a reconciled one keeps its date, amount and accounts (the database refuses too).
 */
export async function updateTransfer(db: DbWithTx, companyId: string, id: string, raw: TransferInput, override: Override = noOverride, version?: number | null): Promise<void> {
  const input = transferInput.parse(raw);
  if (input.fromAccountId === input.toAccountId) throw new UserError("Choose two different accounts", "toAccountId");
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      await assertVersion(tx, companyId, id, version);
      const cur = await lockedForEdit(tx, companyId, id, "transfer");
      const r = await tx.query<{ id: string; account_type: AccountType; is_active: boolean }>(`select id, account_type, is_active from accounts where company_id = $1 and id = any($2::uuid[])`, [companyId, [input.fromAccountId, input.toAccountId]]);
      for (const [aid, field] of [[input.fromAccountId, "fromAccountId"], [input.toAccountId, "toAccountId"]] as const) {
        const a = r.rows.find((x) => x.id === aid);
        const kept = aid === cur.account_id || aid === cur.to_account_id;
        if (!a || (!a.is_active && !kept) || !TRANSFER_TYPES.has(a.account_type)) throw new UserError("Choose a bank, card, asset, liability or equity account", field);
      }
      for (const f of cur.fixed) {
        const net = f.account_id === input.toAccountId ? input.amountCents : f.account_id === input.fromAccountId ? -input.amountCents : 0;
        if (net !== f.net) {
          throw new UserError(f.why === "reconciled"
            ? `This transfer is reconciled on ${f.name}, so its amount and accounts stay as they were. You can change the memo, or undo the reconciliation first.`
            : `This transfer came from a line on your ${f.name} statement, so its amount and its ${f.name} side stay as they were. You can change the date, the memo and the other account.`, "amountCents");
        }
      }
      await tx.query(`delete from ledger_entries where transaction_id = $1`, [id]);
      await tx.query(
        `update transactions set txn_date = $3, account_id = $4, to_account_id = $5, total_cents = $6, private_note = $7, version = version + 1, updated_by = app_auth.uid()
          where id = $1 and company_id = $2`,
        [id, companyId, input.txnDate, input.fromAccountId, input.toAccountId, input.amountCents, input.memo],
      );
      for (const [acct, dr, cr] of [[input.toAccountId, input.amountCents, 0], [input.fromAccountId, 0, input.amountCents]] as const) {
        await tx.query(
          `insert into ledger_entries (company_id, transaction_id, account_id, txn_date, debit_cents, credit_cents, memo) values ($1,$2,$3,$4,$5,$6,$7)`,
          [companyId, id, acct, input.txnDate, dr, cr, input.memo],
        );
      }
    } catch (e) {
      if (!(e instanceof UserError) && String((e as Error)?.message).includes("is reconciled")) throw new UserError("This transfer is reconciled, so its date, amount and accounts stay as they were. You can change the memo, or undo the reconciliation first.");
      friendlyAccountingError(e);
    }
  });
}

/** for re-opening a saved journal entry (view page) */
export async function getJournalLines(db: Queryable, companyId: string, txnId: string) {
  const r = await db.query<{ account: string; account_id: string; side: "debit" | "credit"; amount_cents: number; description: string | null; contact: string | null; contact_id: string | null }>(
    `select a.name as account, a.id as account_id, tl.side, tl.amount_cents, tl.description, c.display_name as contact, tl.contact_id
       from transaction_lines tl join accounts a on a.id = tl.account_id left join contacts c on c.id = tl.contact_id
      where tl.transaction_id = $1 and tl.company_id = $2 and tl.line_kind = 'journal' order by tl.line_no`,
    [txnId, companyId],
  );
  return r.rows;
}

// ---------------------------------------------------------------------------
// void and delete (every transaction form)
// ---------------------------------------------------------------------------

/** what's blocking a void or delete, or null if it can go ahead */
async function blockers(tx: Queryable, id: string, txnType: string): Promise<string | null> {
  if (txnType === "invoice" || txnType === "bill") {
    const n = await tx.query<{ n: number }>(`select count(*)::int as n from transaction_links where to_transaction_id = $1 and link_type in ('payment_application','credit_application') and amount_cents > 0`, [id]);
    if (n.rows[0].n > 0) return txnType === "bill" ? "Payments or credits are applied to this bill. Void or delete them first." : "Payments are applied to this invoice. Void or delete those payments first.";
  }
  if (txnType === "payment" || txnType === "sales_receipt") {
    const d = await tx.query(`select 1 from transaction_links where to_transaction_id = $1 and link_type = 'deposit_item'`, [id]);
    if (d.rows.length) return "This is part of a bank deposit. Void or delete the deposit first.";
  }
  if (txnType === "payment") {
    const r = await tx.query(`select 1 from transaction_links where to_transaction_id = $1 and link_type = 'refund_of'`, [id]);
    if (r.rows.length) return "Part of this payment was refunded through Stripe, and the refund is recorded against it, so it stays as it is.";
  }
  return null;
}

/** invoices a payment was applied to, so their balances can be recomputed after it goes */
async function appliedTo(tx: Queryable, id: string): Promise<string[]> {
  const r = await tx.query<{ to_transaction_id: string }>(`select to_transaction_id from transaction_links where from_transaction_id = $1 and link_type in ('payment_application','credit_application')`, [id]);
  return r.rows.map((x) => x.to_transaction_id);
}

/** an invoice made from an estimate going away: the estimate is accepted again, ready to convert */
async function reopenEstimates(tx: Queryable, id: string) {
  await tx.query(
    `update transactions set status = 'accepted' where status = 'closed' and voided_at is null
        and id in (select to_transaction_id from transaction_links where from_transaction_id = $1 and link_type = 'estimate_to_invoice')`,
    [id],
  );
}

/** a deposit going away puts its payments back in Payments to deposit */
async function releaseDeposit(tx: Queryable, id: string) {
  await tx.query(
    `update transactions set status = 'open' where id in (select to_transaction_id from transaction_links where from_transaction_id = $1 and link_type = 'deposit_item')`,
    [id],
  );
}

async function refreshBalances(tx: Queryable, invoiceIds: string[]) {
  for (const inv of invoiceIds) {
    await tx.query(
      `update transactions t set
          balance_cents = t.total_cents - coalesce((select sum(amount_cents) from transaction_links l where l.to_transaction_id = t.id and l.link_type in ('payment_application','credit_application')), 0),
          status = case
            when t.total_cents - coalesce((select sum(amount_cents) from transaction_links l where l.to_transaction_id = t.id and l.link_type in ('payment_application','credit_application')), 0) = 0 then 'paid'
            when coalesce((select sum(amount_cents) from transaction_links l where l.to_transaction_id = t.id and l.link_type in ('payment_application','credit_application')), 0) > 0 then 'partial'
            when t.sent_at is not null then 'sent' else 'open' end
        where t.id = $1 and t.voided_at is null`,
      [inv],
    );
  }
}

const VOIDABLE = new Set(["invoice", "estimate", "payment", "journal_entry", "transfer", "sales_receipt", "credit_memo", "deposit", "bill", "bill_payment", "expense", "check", "cc_charge", "cc_credit", "vendor_credit"]);

/**
 * Void keeps the document (number, customer, lines) for the record but takes every amount out of
 * the books. Delete removes it. Both refuse while something depends on the transaction, both need
 * the closing password inside a closed period, and the audit log records both.
 */
export async function voidTransaction(db: DbWithTx, companyId: string, id: string, override: Override = noOverride) {
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      const t = (await tx.query<{ txn_type: string; voided_at: string | null; status: string }>(`select txn_type, voided_at, status from transactions where id = $1 and company_id = $2 for update`, [id, companyId])).rows[0];
      if (!t) throw new UserError("That transaction no longer exists");
      if (t.voided_at) throw new UserError("This transaction is already void");
      if (t.status === "draft") throw new UserError("A draft isn't in your books, so there's nothing to void. Delete it instead.");
      if (!VOIDABLE.has(t.txn_type)) throw new UserError("This kind of transaction can't be voided here yet");
      const block = await blockers(tx, id, t.txn_type);
      if (block) throw new UserError(block);
      const invoices = await appliedTo(tx, id);
      if (t.txn_type === "deposit") await releaseDeposit(tx, id);
      await reopenEstimates(tx, id);
      await tx.query(`delete from ledger_entries where transaction_id = $1`, [id]);
      await tx.query(`delete from transaction_links where from_transaction_id = $1`, [id]);
      await tx.query(
        `update transactions set voided_at = now(), status = 'voided', balance_cents = 0,
                private_note = trim(both from concat_ws(' ', 'Voided.', private_note)), updated_by = app_auth.uid()
          where id = $1`,
        [id],
      );
      await refreshBalances(tx, invoices);
    } catch (e) {
      friendlyAccountingError(e);
    }
  });
}

export async function deleteTransaction(db: DbWithTx, companyId: string, id: string, override: Override = noOverride) {
  await db.transaction(async (tx) => {
    try {
      await override(tx);
      const t = (await tx.query<{ txn_type: string }>(`select txn_type from transactions where id = $1 and company_id = $2 for update`, [id, companyId])).rows[0];
      if (!t) throw new UserError("That transaction no longer exists");
      if (!VOIDABLE.has(t.txn_type)) throw new UserError("This kind of transaction can't be deleted here yet");
      const block = await blockers(tx, id, t.txn_type);
      if (block) throw new UserError(block);
      const invoices = await appliedTo(tx, id);
      if (t.txn_type === "deposit") await releaseDeposit(tx, id);
      await reopenEstimates(tx, id);
      await tx.query(`delete from ledger_entries where transaction_id = $1`, [id]); // closing-date trigger checks each line
      await tx.query(`delete from transactions where id = $1`, [id]);
      await refreshBalances(tx, invoices);
    } catch (e) {
      friendlyAccountingError(e);
    }
  });
}

// ---------------------------------------------------------------------------
// company settings (S43)
// ---------------------------------------------------------------------------

export const ENTITY_TYPES = { sole_prop: "Sole proprietor", partnership: "Partnership", llc: "LLC", s_corp: "S corporation", c_corp: "C corporation", nonprofit: "Nonprofit", other: "Other" } as const;

export const companyInput = z.object({
  name: z.string().trim().min(1, "Enter your business name").max(100, "Keep it under 100 characters"),
  legalName: z.string().trim().max(150).optional().transform((v) => v || null),
  ein: z.string().trim().regex(/^(\d{2}-?\d{7})?$/, "Use the 9-digit format 12-3456789").optional().transform((v) => v || null),
  entityType: z.enum(Object.keys(ENTITY_TYPES) as [keyof typeof ENTITY_TYPES]).nullable().optional().transform((v) => v ?? null),
  industry: z.string().trim().max(100).optional().transform((v) => v || null),
  email: z.string().trim().max(254).email("Enter a valid email").or(z.literal("")).optional().transform((v) => v || null),
  phone: z.string().trim().max(40).optional().transform((v) => v || null),
  address: z.object({
    line1: z.string().trim().max(200).optional(), line2: z.string().trim().max(200).optional(),
    city: z.string().trim().max(100).optional(), region: z.string().trim().max(100).optional(),
    postal: z.string().trim().max(20).optional(), country: z.string().trim().max(60).optional(),
  }).optional().default({}),
});
export const advancedInput = z.object({
  fiscalYearStartMonth: z.coerce.number().int().min(1).max(12),
  accountingMethod: z.enum(["accrual", "cash"]),
  timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; } }, "Choose a time zone"),
});

export type CompanySettings = {
  name: string; legal_name: string | null; ein: string | null; entity_type: keyof typeof ENTITY_TYPES | null; industry: string | null;
  address: Record<string, string>; settings: { email?: string; phone?: string };
  fiscal_year_start_month: number; accounting_method: "accrual" | "cash"; timezone: string; closing_date: string | null;
  logo_path: string | null;
};
export async function getCompanySettings(db: Queryable, companyId: string): Promise<CompanySettings | null> {
  const r = await db.query<CompanySettings>(
    `select name, legal_name, ein, entity_type, industry, address, settings, fiscal_year_start_month, accounting_method, timezone, closing_date::text as closing_date, logo_path from companies where id = $1`,
    [companyId],
  );
  return r.rows[0] ?? null;
}

export async function updateCompanyInfo(db: Queryable, companyId: string, raw: z.input<typeof companyInput>) {
  const i = companyInput.parse(raw);
  const r = await db.query(
    `update companies set name = $2, legal_name = $3, ein = $4, entity_type = $5, industry = $6, address = $7::jsonb,
            settings = settings || jsonb_build_object('email', $8::text, 'phone', $9::text)
      where id = $1 returning id`,
    [companyId, i.name, i.legalName, i.ein, i.entityType, i.industry, JSON.stringify(i.address), i.email, i.phone],
  );
  if (r.rows.length === 0) throw new UserError("Only an admin can change company settings");
}

export async function updateAdvanced(db: Queryable, companyId: string, raw: z.input<typeof advancedInput>) {
  const i = advancedInput.parse(raw);
  const r = await db.query(`update companies set fiscal_year_start_month = $2, accounting_method = $3, timezone = $4 where id = $1 returning id`, [companyId, i.fiscalYearStartMonth, i.accountingMethod, i.timezone]);
  if (r.rows.length === 0) throw new UserError("Only an admin can change company settings");
}

// ---------------------------------------------------------------------------
// audit log (S46)
// ---------------------------------------------------------------------------

export type AuditRow = {
  id: string; created_at: string; user_id: string | null; entity_type: string; entity_id: string; action: string; closing_override: boolean;
  what: string; amount_cents: number | null; changes: string[];
};
const TABLE_LABEL: Record<string, string> = { transactions: "Transaction", accounts: "Account", contacts: "Contact", items: "Product or service", companies: "Company settings", company_members: "Team member", invitations: "Invitation", attachments: "Attachment" };
const CONTACT_LABEL: Record<string, string> = { customer: "Customer", vendor: "Vendor", employee: "Employee" };
/** fields that change on every write and say nothing to a person reading the log */
const NOISE = new Set(["updated_at", "created_at", "updated_by", "created_by", "id", "company_id"]);

function describe(entity: string, row: Record<string, unknown> | null): { what: string; amount: number | null } {
  if (!row) return { what: TABLE_LABEL[entity] ?? entity, amount: null };
  if (entity === "transactions") {
    const label = TYPE_LABEL[String(row.txn_type)] ?? String(row.txn_type).replace(/_/g, " ");
    return { what: row.doc_number ? `${label} ${row.doc_number}` : label, amount: row.total_cents == null ? null : Number(row.total_cents) };
  }
  const name = (row.display_name ?? row.name ?? row.file_name ?? row.email) as string | undefined;
  const kind = entity === "contacts" ? CONTACT_LABEL[String(row.kind)] : undefined;
  return { what: name ? `${kind ?? TABLE_LABEL[entity] ?? entity}: ${name}` : TABLE_LABEL[entity] ?? entity, amount: null };
}

/** plain names for columns whose own names mean nothing to a bookkeeper */
const FIELD_LABEL: Record<string, string> = {
  public_token_hash: "customer link", sent_at: "sent date", viewed_at: "opened date", bill_email: "invoice email",
  txn_date: "date", doc_number: "number", customer_memo: "message to customer", private_note: "internal note",
  tax_id: "tax ID", account_number: "account no.", track_1099: "1099 tracking",
};

export async function auditLog(db: Queryable, companyId: string, opts: { entity?: string; before?: string; limit?: number } = {}): Promise<AuditRow[]> {
  const r = await db.query<{ id: string; created_at: string; user_id: string | null; entity_type: string; entity_id: string; action: string; closing_override: boolean; diff: { old: Record<string, unknown> | null; new: Record<string, unknown> | null } | null }>(
    `select id, created_at::text as created_at, user_id, entity_type, entity_id, action, closing_override, diff
       from audit_events
      where company_id = $1 and entity_type = any($2::text[]) and ($3::timestamptz is null or created_at < $3::timestamptz)
      order by created_at desc, id desc limit $4`,
    [companyId, opts.entity ? [opts.entity] : Object.keys(TABLE_LABEL), opts.before ?? null, Math.min(opts.limit ?? 100, 500)],
  );
  return r.rows.map((e) => {
    const { what, amount } = describe(e.entity_type, e.diff?.new ?? e.diff?.old ?? null);
    const changes: string[] = [];
    if (e.action === "update" && e.diff?.old && e.diff?.new) {
      for (const k of Object.keys(e.diff.new)) {
        if (NOISE.has(k)) continue;
        if (JSON.stringify(e.diff.old[k]) !== JSON.stringify(e.diff.new[k])) changes.push(FIELD_LABEL[k] ?? k.replace(/_cents$/, "").replace(/_id$/, "").replace(/_/g, " "));
      }
    }
    return { id: e.id, created_at: e.created_at, user_id: e.user_id, entity_type: e.entity_type, entity_id: e.entity_id, action: e.action, closing_override: e.closing_override, what, amount_cents: amount, changes };
  });
}

/** member emails for the audit log's "who" column (owner connection; only ids from this company) */
export async function memberEmails(base: Queryable, companyId: string): Promise<Map<string, string>> {
  const r = await base.query<{ id: string; email: string }>(
    `select u.id, u.email from company_members m join app_auth.users u on u.id = m.user_id where m.company_id = $1`,
    [companyId],
  );
  return new Map(r.rows.map((x) => [x.id, x.email]));
}

export { toScaled };
