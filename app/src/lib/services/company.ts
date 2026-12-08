import type { Db, Queryable } from "@/lib/db/core";
import { UserError } from "./lists";
import { betaCap, BETA_FULL_MESSAGE } from "@/lib/beta";

export type Company = {
  id: string;
  name: string;
  timezone: string;
  fiscal_year_start_month: number;
  accounting_method: "accrual" | "cash";
  home_currency: string;
  closing_date: string | null;
  industry: string | null;
  role: import("@/lib/auth/permissions").Role;
};

/** the signed-in user's company (one per user for now; a company switcher comes with S45). Needs userDb(). */
/** the company to open: `preferred` (the one picked in the switcher) if they still belong to it, else their first */
export async function getCompany(db: Queryable, preferred?: string | null): Promise<Company | null> {
  const r = await db.query<Company>(
    `select c.id, c.name, c.timezone, c.fiscal_year_start_month, c.accounting_method, c.home_currency, c.closing_date, c.industry, m.role
       from companies c join company_members m on m.company_id = c.id
      where m.user_id = app_auth.uid() and m.status = 'active' order by c.id = $1::uuid desc nulls last, c.created_at limit 1`,
    [preferred && /^[0-9a-f-]{36}$/i.test(preferred) ? preferred : null],
  );
  return r.rows[0] ?? null;
}

/** today's date in the company's time zone, as YYYY-MM-DD (never the server's clock zone) */
export function companyToday(company: Pick<Company, "timezone">, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: company.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

import { CHART_KINDS, type ChartKind, type SeedAccount } from "@/lib/starter-charts";

/** Starter chart of accounts. Written for this app; names are ordinary bookkeeping terms. */
export const STARTER_ACCOUNTS: SeedAccount[] = [
  { name: "Checking", type: "bank", detail: "checking", number: "1000" },
  { name: "Savings", type: "bank", detail: "savings", number: "1010" },
  { name: "Accounts receivable", type: "accounts_receivable", detail: "accounts_receivable", role: "accounts_receivable", number: "1200" },
  { name: "Payments to deposit", type: "other_current_asset", detail: "undeposited_funds", role: "undeposited_funds", number: "1300" },
  { name: "Card processor clearing", type: "other_current_asset", detail: "clearing", role: "stripe_clearing", number: "1310" },
  { name: "Uncategorized asset", type: "other_current_asset", detail: "other_current_assets", role: "uncategorized_asset", number: "1390" },
  { name: "Inventory", type: "other_current_asset", detail: "inventory", role: "inventory_asset", number: "1400" },
  { name: "Prepaid expenses", type: "other_current_asset", detail: "prepaid_expenses", number: "1450" },
  { name: "Equipment", type: "fixed_asset", detail: "machinery_and_equipment", number: "1500" },
  { name: "Accumulated depreciation", type: "fixed_asset", detail: "accumulated_depreciation", number: "1590" },
  { name: "Accounts payable", type: "accounts_payable", detail: "accounts_payable", role: "accounts_payable", number: "2000" },
  { name: "Business credit card", type: "credit_card", detail: "credit_card", number: "2100" },
  { name: "Loan payable", type: "long_term_liability", detail: "notes_payable", number: "2700" },
  { name: "Owner investment", type: "equity", detail: "owners_equity", number: "3000" },
  { name: "Owner draws", type: "equity", detail: "owners_draw", role: "owner_draw", number: "3100" },
  { name: "Opening balance equity", type: "equity", detail: "opening_balance_equity", role: "opening_balance_equity", number: "3800" },
  { name: "Retained earnings", type: "equity", detail: "retained_earnings", role: "retained_earnings", number: "3900" },
  { name: "Service income", type: "income", detail: "service_fee_income", number: "4000" },
  { name: "Product sales", type: "income", detail: "sales_of_product_income", number: "4100" },
  { name: "Discounts given", type: "income", detail: "discounts_refunds_given", role: "sales_discounts", number: "4900" },
  { name: "Uncategorized income", type: "income", detail: "other_primary_income", role: "uncategorized_income", number: "4990" },
  { name: "Interest earned", type: "other_income", detail: "interest_earned", number: "7000" },
  { name: "Cost of goods sold", type: "cost_of_goods_sold", detail: "supplies_materials_cogs", role: "cost_of_goods_sold", number: "5000" },
  { name: "Advertising and marketing", type: "expense", detail: "advertising_promotional", number: "6000" },
  { name: "Bank and card fees", type: "expense", detail: "bank_charges", number: "6010" },
  { name: "Contract labor", type: "expense", detail: "contractors", number: "6020" },
  { name: "Insurance", type: "expense", detail: "insurance", number: "6030" },
  { name: "Meals", type: "expense", detail: "entertainment_meals", number: "6040" },
  { name: "Office supplies", type: "expense", detail: "office_general_admin", number: "6050" },
  { name: "Product orders", type: "expense", detail: "other_miscellaneous_service_cost", number: "6055" },
  { name: "Rent", type: "expense", detail: "rent_or_lease_of_buildings", number: "6060" },
  { name: "Software and subscriptions", type: "expense", detail: "office_general_admin", number: "6070" },
  { name: "Travel", type: "expense", detail: "travel", number: "6080" },
  { name: "Utilities", type: "expense", detail: "utilities", number: "6090" },
  { name: "Reconciliation differences", type: "expense", detail: "other_miscellaneous_service_cost", role: "reconciliation_discrepancies", number: "6900" },
  { name: "Uncategorized expense", type: "expense", detail: "other_miscellaneous_service_cost", role: "uncategorized_expense", number: "6990" },
];

export type CreateCompanyInput = {
  name: string;
  timezone: string;
  industry?: string | null;
  fiscalYearStartMonth?: number;
  accountingMethod?: "accrual" | "cash";
  /** which starter chart to add on top of the base one */
  chart?: ChartKind;
};

/** F01: company + admin membership (create_company), then the starter lists. One DB transaction. */
export async function createCompany(db: Pick<Db, "transaction">, input: CreateCompanyInput) {
  return db.transaction(async (tx) => {
    const { rows } = await tx
      .query<{ id: string }>(`select create_company($1, $2, $3) as id`, [input.name.trim(), input.timezone, betaCap()])
      .catch((e: Error) => {
        if (/beta_full/.test(e.message)) throw new UserError(BETA_FULL_MESSAGE);
        throw e;
      });
    const id = rows[0].id;
    const kind = CHART_KINDS[input.chart ?? "general"] ?? CHART_KINDS.general;
    await tx.query(
      `update companies set industry = $2, fiscal_year_start_month = $3, accounting_method = $4 where id = $1`,
      [id, input.industry || (input.chart && input.chart !== "general" ? kind.label : null), input.fiscalYearStartMonth ?? 1, input.accountingMethod ?? "accrual"],
    );
    for (const a of [...STARTER_ACCOUNTS, ...(kind.accounts as readonly SeedAccount[])]) {
      await tx.query(
        `insert into accounts (company_id, name, number, account_type, detail_type, system_role) values ($1,$2,$3,$4,$5,$6)`,
        [id, a.name, a.number ?? null, a.type, a.detail, a.role ?? null],
      );
    }
    for (const [name, days] of [["Due on receipt", 0], ["Net 15", 15], ["Net 30", 30], ["Net 60", 60]] as const) {
      await tx.query(`insert into terms (company_id, name, due_days) values ($1,$2,$3)`, [id, name, days]);
    }
    for (const [name, method] of [["Cash", "cash"], ["Check", "check"], ["Card", "card"], ["Bank transfer", "bank_transfer"]] as const) {
      await tx.query(`insert into payment_methods (company_id, name, kind) values ($1,$2,$3)`, [id, name, method]);
    }
    return id;
  });
}

export async function systemAccountId(db: Queryable, companyId: string, role: string): Promise<string> {
  const r = await db.query<{ id: string }>(`select id from accounts where company_id = $1 and system_role = $2 limit 1`, [companyId, role]);
  if (!r.rows[0]) throw new Error(`missing system account ${role}`);
  return r.rows[0].id;
}
