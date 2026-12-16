import "server-only";
import type { Queryable } from "@/lib/db/core";
import { listAccounts, listContacts, listItems, listPaymentMethods, listTerms } from "@/lib/services/lists";
import { formatMoney } from "@/components/ui";
import { exemptionText, type ExemptionReason } from "@/lib/tax-exemption";
import type { SalesFormData } from "./invoices/new/invoice-form";
import { taxFormData } from "@/lib/services/sales-tax";

/** everything the invoice, sales receipt and credit memo forms need to choose from */
export async function salesFormData(db: Queryable, companyId: string, today: string): Promise<SalesFormData> {
  const [customers, items, terms, accounts, methods, tax] = await Promise.all([
    listContacts(db, companyId, { kind: "customer", today }),
    listItems(db, companyId),
    listTerms(db, companyId),
    listAccounts(db, companyId),
    listPaymentMethods(db, companyId),
    taxFormData(db, companyId),
  ]);
  // the usual income accounts first; built-in ones (discounts, uncategorized) last
  const incomeAccounts = accounts
    .filter((a) => a.account_type === "income" || a.account_type === "other_income")
    .sort((a, b) => Number(!!a.system_role) - Number(!!b.system_role));
  const depositAccounts = accounts
    .filter((a) => a.system_role === "undeposited_funds" || a.account_type === "bank")
    .sort((a, b) => Number(b.system_role === "undeposited_funds") - Number(a.system_role === "undeposited_funds"));
  return {
    customers: customers.map((c) => ({ value: c.id, label: c.display_name, hint: c.open_cents ? `owes ${formatMoney(Number(c.open_cents))}` : undefined })),
    customerTerms: Object.fromEntries(customers.filter((c) => c.terms_id).map((c) => [c.id, c.terms_id!])),
    customerExempt: Object.fromEntries(customers.filter((c) => !c.taxable).map((c) => [c.id, exemptionText(c.tax_exemption_reason as ExemptionReason | null, c.tax_exemption_details)])),
    incomeAccounts: incomeAccounts.map((a) => ({ id: a.id, name: a.name })),
    depositAccounts: depositAccounts.map((a) => ({ id: a.id, name: a.system_role === "undeposited_funds" ? `${a.name} (deposit later)` : a.name })),
    paymentMethods: methods.map((m) => ({ id: m.id, name: m.name })),
    items: items.map((i) => ({ id: i.id, name: i.name, description: i.sales_description, priceCents: i.unit_price_cents, taxable: i.taxable })),
    tax,
    terms: terms.map((t) => ({ id: t.id, name: t.name, dueDays: t.due_days, dayOfMonthDue: t.day_of_month_due })),
    today,
    defaultTermsId: terms.find((t) => t.name === "Net 30")?.id ?? null,
  };
}
