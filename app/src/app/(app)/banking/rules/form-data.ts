import "server-only";
import type { Queryable } from "@/lib/db/core";
import { ACCOUNT_TYPE_LABEL, listAccounts, listContacts } from "@/lib/services/lists";
import { byName } from "@/lib/util/sort";
import type { RuleFormData } from "./rule-form";

export async function ruleFormData(db: Queryable, companyId: string, today: string): Promise<RuleFormData> {
  const [accounts, vendors, customers] = await Promise.all([
    listAccounts(db, companyId),
    listContacts(db, companyId, { kind: "vendor", today }),
    listContacts(db, companyId, { kind: "customer", today }),
  ]);
  const rank = (t: string) => (t === "expense" ? 0 : t === "income" ? 1 : 2);
  return {
    categories: accounts
      .filter((a) => a.is_active && !["accounts_receivable", "accounts_payable", "bank", "credit_card"].includes(a.account_type))
      .sort((a, b) => rank(a.account_type) - rank(b.account_type) || byName((x: typeof a) => x.name)(a, b))
      .map((a) => ({ value: a.id, label: a.name, hint: ACCOUNT_TYPE_LABEL[a.account_type] })),
    payees: [
      ...vendors.map((v) => ({ value: v.id, label: v.display_name, group: "Vendors" })),
      ...customers.map((c) => ({ value: c.id, label: c.display_name, group: "Customers" })),
    ],
    bankAccounts: accounts.filter((a) => a.is_active && (a.account_type === "bank" || a.account_type === "credit_card")).map((a) => ({ id: a.id, name: a.name })),
  };
}
