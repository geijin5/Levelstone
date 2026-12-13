import "server-only";
import type { Queryable } from "@/lib/db/core";
import { ACCOUNT_TYPE_LABEL, listAccounts, listContacts, listPaymentMethods, listTerms } from "@/lib/services/lists";
import { byName } from "@/lib/util/sort";
import { formatMoney } from "@/components/ui";
import { ownMoneyAccount } from "@/lib/util/own-money";
import type { PayFrom, PurchaseFormData } from "./purchase-form";

const NOT_A_CATEGORY = new Set(["accounts_receivable", "accounts_payable"]);

/** what something can be paid from: the bank accounts and cards, then the owner's own money */
export function payFromOptions(accounts: Awaited<ReturnType<typeof listAccounts>>, keepId?: string | null): PayFrom[] {
  const own = ownMoneyAccount(accounts);
  return [
    ...accounts.filter((a) => a.id !== own?.id && ((a.is_active && (a.account_type === "bank" || a.account_type === "credit_card")) || a.id === keepId))
      .map((a) => ({ id: a.id, name: a.name, isCard: a.account_type === "credit_card", own: a.account_type === "equity", balanceCents: a.balance_cents })),
    ...(own ? [{ id: own.id, name: `My own money (${own.name})`, isCard: false, own: true, balanceCents: own.balance_cents }] : []),
  ];
}

/** everything the bill, expense and vendor credit forms need to choose from */
export async function purchaseFormData(db: Queryable, companyId: string, today: string): Promise<PurchaseFormData> {
  const [vendors, customers, terms, accounts, methods, items] = await Promise.all([
    listContacts(db, companyId, { kind: "vendor", today }),
    listContacts(db, companyId, { kind: "customer", today }),
    listTerms(db, companyId),
    listAccounts(db, companyId),
    listPaymentMethods(db, companyId),
    db.query<{ id: string; name: string; purchase_description: string | null; purchase_cost_cents: string | null }>(
      `select id, name, purchase_description, purchase_cost_cents::text as purchase_cost_cents from items
        where company_id = $1 and is_active and expense_account_id is not null and item_type <> 'category'`,
      [companyId],
    ),
  ]);
  // expense accounts first (what you'll pick most), then the rest of the chart by type
  const rank = (t: string) => (t === "expense" ? 0 : t === "cost_of_goods_sold" ? 1 : t === "other_expense" ? 2 : 3);
  const categories = accounts
    .filter((a) => a.is_active && !NOT_A_CATEGORY.has(a.account_type))
    .sort((a, b) => rank(a.account_type) - rank(b.account_type) || byName((x: typeof a) => x.name)(a, b));
  const expenseAccounts = accounts.filter((a) => a.is_active && ["expense", "other_expense", "cost_of_goods_sold"].includes(a.account_type));
  return {
    vendors: vendors.map((v) => ({ value: v.id, label: v.display_name, hint: Number(v.open_cents) ? `owed ${formatMoney(Number(v.open_cents))}` : undefined })),
    payees: [
      ...vendors.map((v) => ({ value: v.id, label: v.display_name, group: "Vendors" })),
      ...customers.map((c) => ({ value: c.id, label: c.display_name, group: "Customers" })),
    ],
    vendorTerms: Object.fromEntries(vendors.filter((v) => v.terms_id).map((v) => [v.id, v.terms_id!])),
    categories: categories.map((a) => ({ value: a.id, label: a.name, hint: ACCOUNT_TYPE_LABEL[a.account_type] })),
    expenseAccounts: expenseAccounts.map((a) => ({ id: a.id, name: a.name })),
    payFrom: payFromOptions(accounts),
    paymentMethods: methods.map((m) => ({ id: m.id, name: m.name })),
    items: items.rows.sort(byName((i) => i.name)).map((i) => ({ id: i.id, name: i.name, description: i.purchase_description, costCents: i.purchase_cost_cents })),
    terms: terms.map((t) => ({ id: t.id, name: t.name, dueDays: t.due_days, dayOfMonthDue: t.day_of_month_due })),
    today,
    defaultTermsId: terms.find((t) => t.name === "Net 30")?.id ?? null,
  };
}
