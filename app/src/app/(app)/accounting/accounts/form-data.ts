import { ACCOUNT_TYPE_LABEL, type AccountType } from "@/lib/services/lists";

/** account types grouped the way people think about them, for the type picker */
export const TYPE_GROUPS: { label: string; types: { value: AccountType; label: string }[] }[] = [
  { label: "Assets", types: (["bank", "accounts_receivable", "other_current_asset", "fixed_asset", "other_asset"] as const).map((value) => ({ value, label: ACCOUNT_TYPE_LABEL[value] })) },
  { label: "Liabilities", types: (["accounts_payable", "credit_card", "other_current_liability", "long_term_liability"] as const).map((value) => ({ value, label: ACCOUNT_TYPE_LABEL[value] })) },
  { label: "Equity", types: [{ value: "equity", label: ACCOUNT_TYPE_LABEL.equity }] },
  { label: "Income", types: (["income", "other_income"] as const).map((value) => ({ value, label: ACCOUNT_TYPE_LABEL[value] })) },
  { label: "Expenses", types: (["cost_of_goods_sold", "expense", "other_expense"] as const).map((value) => ({ value, label: ACCOUNT_TYPE_LABEL[value] })) },
];
