/** the reports centre (S39). `built` flips as each report lands. */
export const REPORTS: { group: string; items: { key: string; title: string; about: string; built?: boolean }[] }[] = [
  { group: "How the business is doing", items: [
    { key: "profit-and-loss", title: "Profit and loss", about: "Income minus expenses for a period", built: true },
    { key: "balance-sheet", title: "Balance sheet", about: "What you own and owe on a date", built: true },
    { key: "cash-flow", title: "Cash flow", about: "Where cash came from and went" },
    { key: "cash-flow-forecast", title: "Cash-flow forecast", about: "Your bank balance over the next 30, 60 or 90 days, from what’s due in and out", built: true },
  ] },
  { group: "Who owes whom", items: [
    { key: "ar-aging", title: "Money owed to you, by age", about: "Unpaid invoices grouped by how late they are", built: true },
    { key: "ap-aging", title: "Money you owe, by age", about: "Unpaid bills grouped by due date", built: true },
  ] },
  { group: "Accountant", items: [
    { key: "general-ledger", title: "General ledger", about: "Every entry in every account, or one account’s transaction detail", built: true },
    { key: "trial-balance", title: "Trial balance", about: "Debit and credit balances for every account", built: true },
  ] },
];
