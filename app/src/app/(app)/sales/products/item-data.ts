import "server-only";
import type { Queryable } from "@/lib/db/core";
import { listAccounts } from "@/lib/services/lists";

/** `keep`: the income account the item being edited already has, listed even if it isn't an income account */
export async function itemAccounts(db: Queryable, companyId: string, keep: string | null = null) {
  const accts = await listAccounts(db, companyId);
  return {
    incomeAccounts: accts.filter((a) => a.account_type === "income" || a.account_type === "other_income" || a.id === keep).sort((a, b) => Number(!!a.system_role) - Number(!!b.system_role)).map((a) => ({ id: a.id, name: a.name })),
    expenseAccounts: accts.filter((a) => ["expense", "other_expense", "cost_of_goods_sold"].includes(a.account_type)).map((a) => ({ id: a.id, name: a.name })),
    cogsAccountId: accts.find((a) => a.system_role === "cost_of_goods_sold")?.id,
  };
}
