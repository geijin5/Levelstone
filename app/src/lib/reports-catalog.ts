/** the reports centre (S39). `built` flips as each report lands. */
export const REPORTS: { group: string; items: { key: string; title: string; about: string; built?: boolean; /** a report with its own page elsewhere */ href?: string }[] }[] = [
  { group: "How the business is doing", items: [
    { key: "profit-and-loss", title: "Profit and loss", about: "Income minus expenses for a period", built: true },
    { key: "profit-by-location", title: "Profit and loss by location", about: "Each of your locations side by side, with the total", built: true },
    { key: "balance-sheet", title: "Balance sheet", about: "What you own and owe on a date", built: true },
    { key: "cash-flow", title: "Cash flow", about: "Where cash came from and went" },
    { key: "cash-flow-forecast", title: "Cash-flow forecast", about: "Your bank balance over the next 30, 60 or 90 days, from what’s due in and out", built: true },
    { key: "seasonal", title: "This year against last", about: "Sales month by month and by shop, against the same time last year", built: true },
    { key: "weather", title: "Sales and weather", about: "Each day's weather next to its sales, how hot and rainy days compare, and the week ahead", built: true },
    { key: "break-even", title: "Break-even", about: "What each shop needs to sell each day to cover its costs, and how this month is going", built: true },
    { key: "owner-pay", title: "Owner pay planner", about: "How much you can safely pay yourself now", built: true },
    { key: "off-season", title: "Off-season planner", about: "What the slow months will cost, and how much to set aside in the busy ones", built: true },
    { key: "events", title: "Events calendar", about: "Fairs, parades and school days: on Home the week before, and their sales against a usual day afterwards", built: true },
    { key: "best-sellers", title: "Best sellers", about: "What sells most from Square, at each shop, and your busiest days and hours", built: true },
  ] },
  { group: "Who owes whom", items: [
    { key: "ar-aging", title: "Money owed to you, by age", about: "Unpaid invoices grouped by how late they are", built: true },
    { key: "ap-aging", title: "Money you owe, by age", about: "Unpaid bills grouped by due date", built: true },
  ] },
  { group: "Accountant", items: [
    { key: "general-ledger", title: "General ledger", about: "Every entry in every account, or one account’s transaction detail", built: true },
    { key: "trial-balance", title: "Trial balance", about: "Debit and credit balances for every account", built: true },
  ] },
  { group: "Taxes", items: [
    { key: "1099-summary", title: "1099 summary", about: "What you paid each 1099 vendor this year, and who needs a 1099-NEC", built: true, href: "/expenses/vendors/1099" },
  ] },
];
