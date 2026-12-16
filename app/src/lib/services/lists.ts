import { byName } from "@/lib/util/sort";
import { z } from "zod";
import type { Queryable } from "@/lib/db/core";

// ---------------------------------------------------------------------------
// accounts
// ---------------------------------------------------------------------------

export type AccountType =
  | "bank" | "accounts_receivable" | "other_current_asset" | "fixed_asset" | "other_asset"
  | "accounts_payable" | "credit_card" | "other_current_liability" | "long_term_liability"
  | "equity" | "income" | "other_income" | "cost_of_goods_sold" | "expense" | "other_expense";

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  bank: "Bank", accounts_receivable: "Accounts receivable", other_current_asset: "Other current asset",
  fixed_asset: "Fixed asset", other_asset: "Other asset", accounts_payable: "Accounts payable",
  credit_card: "Credit card", other_current_liability: "Other current liability", long_term_liability: "Long-term liability",
  equity: "Equity", income: "Income", other_income: "Other income", cost_of_goods_sold: "Cost of goods sold",
  expense: "Expense", other_expense: "Other expense",
};

/** accounts whose normal balance is a debit */
export const DEBIT_NORMAL = new Set<AccountType>(["bank", "accounts_receivable", "other_current_asset", "fixed_asset", "other_asset", "cost_of_goods_sold", "expense", "other_expense"]);

export const ACCOUNT_TYPE_ORDER: AccountType[] = [
  "bank", "accounts_receivable", "other_current_asset", "fixed_asset", "other_asset",
  "accounts_payable", "credit_card", "other_current_liability", "long_term_liability", "equity",
  "income", "other_income", "cost_of_goods_sold", "expense", "other_expense",
];

export type AccountRow = {
  id: string;
  name: string;
  number: string | null;
  account_type: AccountType;
  detail_type: string;
  parent_id: string | null;
  system_role: string | null;
  is_active: boolean;
  /** in the account's normal direction: a positive bank balance, a positive A/P balance */
  balance_cents: number;
};

export async function listAccounts(db: Queryable, companyId: string, opts: { asOf?: string; includeInactive?: boolean } = {}): Promise<(AccountRow & { depth: number })[]> {
  const r = await db.query<Omit<AccountRow, "balance_cents"> & { net_debit: number }>(
    `select a.id, a.name, a.number, a.account_type, a.detail_type, a.parent_id, a.system_role, a.is_active,
            coalesce(sum(l.debit_cents - l.credit_cents), 0)::bigint as net_debit
       from accounts a
       left join ledger_entries l on l.account_id = a.id and ($2::date is null or l.txn_date <= $2::date)
      where a.company_id = $1 and ($3 or a.is_active)
      group by a.id`,
    [companyId, opts.asOf ?? null, !!opts.includeInactive],
  );
  const rows = r.rows.map(({ net_debit, ...a }) => ({ ...a, balance_cents: DEBIT_NORMAL.has(a.account_type) ? Number(net_debit) : -Number(net_debit) }));
  return sortAccountTree(rows);
}

/** type order, then parents before their children, then number/name */
export function sortAccountTree<T extends { id: string; parent_id: string | null; account_type: AccountType; number: string | null; name: string }>(rows: T[]): (T & { depth: number })[] {
  const byParent = new Map<string | null, T[]>();
  for (const r of rows) {
    const k = r.parent_id && rows.some((x) => x.id === r.parent_id) ? r.parent_id : null;
    byParent.set(k, [...(byParent.get(k) ?? []), r]);
  }
  const cmp = (a: T, b: T) =>
    ACCOUNT_TYPE_ORDER.indexOf(a.account_type) - ACCOUNT_TYPE_ORDER.indexOf(b.account_type) ||
    (a.number ?? "~").localeCompare(b.number ?? "~") || a.name.localeCompare(b.name);
  const out: (T & { depth: number })[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const r of (byParent.get(parent) ?? []).sort(cmp)) {
      out.push({ ...r, depth });
      walk(r.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

// ---------------------------------------------------------------------------
// contacts
// ---------------------------------------------------------------------------

export type ContactRow = {
  id: string;
  kind: "customer" | "vendor" | "employee";
  display_name: string;
  company_name: string | null;
  emails: string[];
  phone: string | null;
  terms_id: string | null;
  is_active: boolean;
  taxable: boolean;
  tax_exemption_reason: string | null;
  tax_exemption_details: string | null;
  open_cents: number;
  overdue_cents: number;
};

export async function listContacts(db: Queryable, companyId: string, opts: { kind: "customer" | "vendor"; q?: string; today: string; includeInactive?: boolean }): Promise<ContactRow[]> {
  const docTypes = opts.kind === "customer" ? ["invoice"] : ["bill"];
  const r = await db.query<ContactRow>(
    `select c.id, c.kind, c.display_name, c.company_name, c.emails, c.phone, c.terms_id, c.is_active, c.taxable, c.tax_exemption_reason, c.tax_exemption_details,
            coalesce(sum(t.balance_cents) filter (where t.id is not null), 0)::bigint as open_cents,
            coalesce(sum(t.balance_cents) filter (where t.due_date < $4::date), 0)::bigint as overdue_cents
       from contacts c
       left join transactions t on t.contact_id = c.id and t.txn_type = any($3) and t.voided_at is null and t.balance_cents > 0
      where c.company_id = $1 and c.kind = $2 and (c.is_active or $6)
        and ($5::text is null or c.display_name ilike '%' || $5 || '%' or c.company_name ilike '%' || $5 || '%')
      group by c.id
      order by lower(c.display_name)`,
    [companyId, opts.kind, docTypes, opts.today, opts.q?.trim() || null, !!opts.includeInactive],
  );
  return r.rows.sort(byName((c) => c.display_name));
}

export const contactInput = z.object({
  kind: z.enum(["customer", "vendor"]),
  displayName: z.string().trim().min(1, "Enter a display name").max(200),
  companyName: z.string().trim().max(200).optional().nullable(),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email")]).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  termsId: z.string().uuid().optional().nullable(),
});

export async function createContact(db: Queryable, companyId: string, raw: z.input<typeof contactInput>) {
  const input = contactInput.parse(raw);
  try {
    const r = await db.query<{ id: string }>(
      `insert into contacts (company_id, kind, display_name, company_name, emails, phone, terms_id)
       values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [companyId, input.kind, input.displayName, input.companyName || null, input.email ? [input.email] : [], input.phone || null, input.termsId ?? null],
    );
    return r.rows[0].id;
  } catch (e) {
    if (String((e as Error).message).includes("contacts_display_name_unique")) {
      throw new UserError("Another customer, vendor or employee already uses that name", "displayName");
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------
// items, terms, payment methods
// ---------------------------------------------------------------------------

export type ItemRow = {
  id: string;
  name: string;
  sku: string | null;
  item_type: "service" | "non_inventory" | "inventory" | "bundle" | "category";
  sales_description: string | null;
  unit_price_cents: string | null;
  income_account_id: string | null;
  is_active: boolean;
  /** sales tax is charged on it by default */
  taxable: boolean;
};

export async function listItems(db: Queryable, companyId: string): Promise<ItemRow[]> {
  const r = await db.query<ItemRow>(
    `select id, name, sku, item_type, sales_description, unit_price_cents, income_account_id, is_active, taxable
       from items where company_id = $1 and is_active and item_type <> 'category' order by lower(name)`,
    [companyId],
  );
  return r.rows.sort(byName((i) => i.name));
}

export async function createItem(
  db: Queryable,
  companyId: string,
  input: { name: string; type: "service" | "non_inventory"; salesDescription?: string; unitPriceCents?: number; incomeAccountId: string; sku?: string },
) {
  const r = await db.query<{ id: string }>(
    `insert into items (company_id, name, sku, item_type, sales_description, unit_price_cents, income_account_id)
     values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [companyId, input.name, input.sku ?? null, input.type, input.salesDescription ?? null, input.unitPriceCents ?? null, input.incomeAccountId],
  );
  return r.rows[0].id;
}

export type TermRow = { id: string; name: string; due_days: number | null; day_of_month_due: number | null };
export async function listTerms(db: Queryable, companyId: string): Promise<TermRow[]> {
  return (await db.query<TermRow>(`select id, name, due_days, day_of_month_due from terms where company_id = $1 and is_active order by coalesce(due_days, 999), name`, [companyId])).rows;
}

export type PaymentMethodRow = { id: string; name: string };
export async function listPaymentMethods(db: Queryable, companyId: string): Promise<PaymentMethodRow[]> {
  return (await db.query<PaymentMethodRow>(`select id, name from payment_methods where company_id = $1 and is_active order by name`, [companyId])).rows;
}

/** an error the user can fix; `field` points the form at the input */
export class UserError extends Error {
  constructor(message: string, readonly field?: string) {
    super(message);
  }
}
