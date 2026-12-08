import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { assertBalanced, lineAmountCents, type Entry } from "@/lib/ledger/post";
import { systemAccountId } from "./company";
import { UserError } from "./lists";

/**
 * Inventory: products you stock and count.
 *
 * - Buying one (a bill, expense or check line) debits the Inventory asset account instead of an
 *   expense, and adds to the quantity on hand.
 * - Selling one (an invoice or sales receipt) takes it out of stock at its average cost: debit the
 *   item's cost account (Cost of goods sold), credit Inventory. A credit memo or refund puts it back.
 * - Quantity on hand is counted from the transactions themselves (anything not void or a draft),
 *   so editing or voiding a sale or purchase puts the count right automatically.
 * - Average cost is the item's Inventory value divided by its quantity on hand on the sale date.
 * - A starting quantity, and a later count that doesn't match, is an inventory adjustment.
 *
 * The cost entries are written by addInventoryCost, which insertEntries calls for every
 * transaction it posts, so every sales form (new, edited) costs its inventory lines the same way.
 */

const IN = ["bill", "expense", "check", "cc_charge", "credit_memo", "refund_receipt"];
const OUT = ["invoice", "sales_receipt", "vendor_credit", "cc_credit"];
const SALES_OUT = ["invoice", "sales_receipt"];
const SALES_IN = ["credit_memo", "refund_receipt"];

const qtySql = `
  sum(case when t.txn_type = any($IN) then l.qty when t.txn_type = any($OUT) then -l.qty when t.txn_type = 'inventory_adjustment' then l.qty else 0 end)`;

/** quantity on hand per inventory item, optionally as of a date and leaving out one transaction */
export async function onHand(db: Queryable, companyId: string, opts: { itemIds?: string[]; asOf?: string; exclude?: string } = {}): Promise<Map<string, number>> {
  const r = await db.query<{ item_id: string; qty: string | null }>(
    `select i.id as item_id, coalesce(${qtySql.replace("$IN", "$2::text[]").replace("$OUT", "$3::text[]")}, 0)::text as qty
       from items i
       left join transaction_lines l on l.item_id = i.id and l.line_kind = 'item'
       left join transactions t on t.id = l.transaction_id and t.voided_at is null and t.status <> 'draft'
            and ($5::date is null or t.txn_date <= $5::date) and ($6::uuid is null or t.id <> $6::uuid)
      where i.company_id = $1 and i.item_type = 'inventory' and ($4::uuid[] is null or i.id = any($4::uuid[]))
      group by i.id`,
    [companyId, IN, OUT, opts.itemIds ?? null, opts.asOf ?? null, opts.exclude ?? null],
  );
  return new Map(r.rows.map((x) => [x.item_id, Number(x.qty ?? 0)]));
}

/** an item's value in its Inventory account, as of a date, leaving out one transaction */
async function valueOf(db: Queryable, item: { id: string; asset_account_id: string }, asOf: string, exclude: string | null): Promise<number> {
  const r = await db.query<{ v: string }>(
    `select coalesce(sum(debit_cents - credit_cents), 0)::text as v from ledger_entries
      where item_id = $1 and account_id = $2 and txn_date <= $3 and ($4::uuid is null or transaction_id <> $4::uuid)`,
    [item.id, item.asset_account_id, asOf, exclude],
  );
  return Number(r.rows[0].v);
}

type InvItem = { id: string; name: string; asset_account_id: string; expense_account_id: string | null; purchase_cost_cents: string | null };

/** average cost per unit (cents, 4 decimals) on a date: value ÷ quantity, or the item's purchase cost when none are on hand */
export async function averageCost(db: Queryable, companyId: string, item: InvItem, asOf: string, exclude: string | null = null): Promise<string> {
  const qty = (await onHand(db, companyId, { itemIds: [item.id], asOf, exclude: exclude ?? undefined })).get(item.id) ?? 0;
  const value = await valueOf(db, item, asOf, exclude);
  if (qty > 0 && value > 0) return (value / qty).toFixed(4);
  return item.purchase_cost_cents ?? "0";
}

/**
 * The cost-of-sales entries for a sales transaction's inventory lines (called by insertEntries
 * after it posts the transaction's own entries). Nothing for any other kind of transaction.
 */
export async function addInventoryCost(tx: Queryable, companyId: string, txnId: string, txnDate: string, lineIds: Map<number, string>): Promise<void> {
  const t = (await tx.query<{ txn_type: string; contact_id: string | null }>(`select txn_type, contact_id from transactions where id = $1`, [txnId])).rows[0];
  if (!t || (!SALES_OUT.includes(t.txn_type) && !SALES_IN.includes(t.txn_type))) return;
  const lines = (await tx.query<InvItem & { line_no: number; qty: string; line_id: string }>(
    `select l.id as line_id, l.line_no, l.qty::text as qty, i.id, i.name, i.asset_account_id, i.expense_account_id, i.purchase_cost_cents::text as purchase_cost_cents
       from transaction_lines l join items i on i.id = l.item_id
      where l.transaction_id = $1 and l.line_kind = 'item' and i.item_type = 'inventory' and l.qty is not null and l.qty <> 0
      order by l.line_no`,
    [txnId],
  )).rows;
  if (!lines.length) return;
  const out = SALES_OUT.includes(t.txn_type);
  const entries: Entry[] = [];
  const cogsFallback = await systemAccountId(tx, companyId, "cost_of_goods_sold");
  for (const l of lines) {
    const avg = await averageCost(tx, companyId, l, txnDate, txnId);
    const cents = lineAmountCents(l.qty, avg);
    if (cents === 0) continue;
    // selling: cost of goods sold up, inventory down; a return the other way round
    const debitCogs = out === cents > 0;
    const amt = Math.abs(cents);
    const memo = `Cost of ${l.name}`;
    const lineNo = l.line_no;
    entries.push(
      { accountId: l.expense_account_id ?? cogsFallback, debitCents: debitCogs ? amt : 0, creditCents: debitCogs ? 0 : amt, lineNo, contactId: t.contact_id, itemId: l.id, memo },
      { accountId: l.asset_account_id, debitCents: debitCogs ? 0 : amt, creditCents: debitCogs ? amt : 0, lineNo, contactId: t.contact_id, itemId: l.id, memo },
    );
    if (!lineIds.has(lineNo)) lineIds.set(lineNo, l.line_id);
  }
  assertBalanced(entries);
  for (const e of entries) {
    await tx.query(
      `insert into ledger_entries (company_id, transaction_id, transaction_line_id, account_id, txn_date, debit_cents, credit_cents, contact_id, item_id, memo)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [companyId, txnId, lineIds.get(e.lineNo!) ?? null, e.accountId, txnDate, e.debitCents, e.creditCents, e.contactId ?? null, e.itemId ?? null, e.memo ?? null],
    );
  }
}

export const adjustInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date"),
  /** the count: how many are actually on hand */
  newQty: z.coerce.number().min(0, "Enter zero or more").max(1e9),
  /** for a starting quantity: what each one cost (cents); otherwise the average cost is used */
  unitCostCents: z.coerce.number().int().min(0).max(1e11).nullable().optional(),
  memo: z.string().trim().max(400).optional().transform((v) => v || null),
});

/**
 * Sets the quantity on hand on a date. The difference is valued at average cost (or `unitCostCents`
 * when given) and posts against the item's cost account (shrinkage, or found stock), or against
 * Opening balance equity when `opening` (the starting quantity of a new item).
 */
export async function adjustInventory(db: Pick<Db, "transaction">, companyId: string, itemId: string, raw: z.input<typeof adjustInput>, opts: { opening?: boolean } = {}): Promise<string | null> {
  const a = adjustInput.parse(raw);
  return db.transaction(async (tx) => {
    const item = (await tx.query<InvItem & { item_type: string }>(
      `select id, name, item_type, asset_account_id, expense_account_id, purchase_cost_cents::text as purchase_cost_cents from items where id = $1 and company_id = $2`, [itemId, companyId],
    )).rows[0];
    if (!item || item.item_type !== "inventory") throw new UserError("That isn't an inventory product");
    const have = (await onHand(tx, companyId, { itemIds: [itemId], asOf: a.date })).get(itemId) ?? 0;
    const delta = Math.round((a.newQty - have) * 10000) / 10000;
    if (delta === 0) return null;
    const unit = a.unitCostCents != null ? String(a.unitCostCents) : await averageCost(tx, companyId, item, a.date);
    const cents = lineAmountCents(delta.toFixed(4), unit);
    const other = opts.opening ? await systemAccountId(tx, companyId, "opening_balance_equity") : item.expense_account_id ?? await systemAccountId(tx, companyId, "cost_of_goods_sold");
    const memo = a.memo ?? (opts.opening ? `Starting quantity of ${item.name}` : `Count of ${item.name}: ${a.newQty}`);
    try {
      const t = await tx.query<{ id: string }>(
        `insert into transactions (company_id, txn_type, txn_date, subtotal_cents, total_cents, balance_cents, status, private_note, created_by, updated_by)
         values ($1,'inventory_adjustment',$2,$3,$3,0,'paid',$4,app_auth.uid(),app_auth.uid()) returning id`,
        [companyId, a.date, Math.abs(cents), memo],
      );
      const id = t.rows[0].id;
      const line = await tx.query<{ id: string }>(
        `insert into transaction_lines (company_id, transaction_id, line_no, line_kind, item_id, account_id, description, qty, rate_cents, amount_cents)
         values ($1,$2,1,'item',$3,$4,$5,$6,$7,$8) returning id`,
        [companyId, id, itemId, item.asset_account_id, memo, delta.toFixed(4), unit, cents],
      );
      if (cents !== 0) {
        const up = cents > 0;
        for (const e of assertBalanced([
          { accountId: item.asset_account_id, debitCents: up ? cents : 0, creditCents: up ? 0 : -cents },
          { accountId: other, debitCents: up ? 0 : -cents, creditCents: up ? cents : 0 },
        ])) {
          await tx.query(
            `insert into ledger_entries (company_id, transaction_id, transaction_line_id, account_id, txn_date, debit_cents, credit_cents, item_id, memo) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [companyId, id, line.rows[0].id, e.accountId, a.date, e.debitCents, e.creditCents, itemId, memo],
          );
        }
      }
      return id;
    } catch (e) {
      if (String((e as Error)?.message).includes("books are closed")) throw new UserError("That date is in a closed period. Pick a later date.", "date");
      throw e;
    }
  });
}

export type StockRow = { id: string; qty: number; value_cents: number; avg_cents: number };

/** quantity, value and average cost of every inventory item today */
export async function stockSummary(db: Queryable, companyId: string): Promise<Map<string, StockRow>> {
  const qty = await onHand(db, companyId);
  const vals = (await db.query<{ id: string; v: string }>(
    `select i.id, coalesce(sum(e.debit_cents - e.credit_cents), 0)::text as v
       from items i left join ledger_entries e on e.item_id = i.id and e.account_id = i.asset_account_id
      where i.company_id = $1 and i.item_type = 'inventory' group by i.id`, [companyId],
  )).rows;
  return new Map(vals.map((r) => {
    const q = qty.get(r.id) ?? 0, v = Number(r.v);
    return [r.id, { id: r.id, qty: q, value_cents: v, avg_cents: q > 0 ? Math.round(v / q) : 0 }];
  }));
}

/** the movements of one item: every purchase, sale and adjustment with the running quantity */
export async function stockHistory(db: Queryable, companyId: string, itemId: string) {
  const rows = (await db.query<{ id: string; txn_type: string; txn_date: string; doc_number: string | null; contact: string | null; qty: string }>(
    `select t.id, t.txn_type, t.txn_date::text as txn_date, t.doc_number, c.display_name as contact,
            (case when t.txn_type = any($3::text[]) then l.qty when t.txn_type = any($4::text[]) then -l.qty when t.txn_type = 'inventory_adjustment' then l.qty else 0 end)::text as qty
       from transaction_lines l join transactions t on t.id = l.transaction_id left join contacts c on c.id = t.contact_id
      where l.item_id = $2 and l.company_id = $1 and l.line_kind = 'item' and t.voided_at is null and t.status <> 'draft'
      order by t.txn_date, t.created_at`,
    [companyId, itemId, IN, OUT],
  )).rows;
  let run = 0;
  return rows.map((r) => ({ ...r, qty: Number(r.qty), onHand: (run = Math.round((run + Number(r.qty)) * 10000) / 10000) })).reverse();
}
