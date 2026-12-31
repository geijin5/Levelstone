/**
 * Every web screen from replica/recon.md, with its route. The nav, the "+ New" menu and the
 * stub pages read from here. `built` flips when a real page replaces the stub; replica-diff and
 * the build log use the IDs. Mobile screens (S56-S61) are the Expo app (phase 3), not web routes.
 */
export type Screen = {
  id: string;
  title: string;
  path: string; // may contain [param] segments
  purpose: string;
  milestone: "M1" | "M2" | "M3" | "M4" | "M5" | "M6" | "M7" | "M8";
  built?: boolean;
};

export const SCREENS: Screen[] = [
  { id: "S01", title: "Set up your company", path: "/setup", purpose: "Name, time zone and fiscal year for a new company", milestone: "M1", built: true },
  { id: "S02", title: "Home", path: "/", purpose: "Cash, money owed to you and this month's profit at a glance", milestone: "M2", built: true },
  { id: "S04", title: "Search", path: "/search", purpose: "Find transactions, contacts and amounts", milestone: "M7", built: true },
  { id: "S05", title: "Bank transactions", path: "/banking", purpose: "Review, categorize and match imported bank lines", milestone: "M5", built: true },
  { id: "S06", title: "Square connection", path: "/banking/connections", purpose: "Connect Square; refresh, reconnect or disconnect it", milestone: "M7", built: true },
  { id: "S07", title: "Upload bank transactions", path: "/banking/upload", purpose: "Import a CSV, QFX or OFX statement file", milestone: "M5", built: true },
  { id: "S08", title: "Bank rules", path: "/banking/rules", purpose: "Categorize repeat transactions automatically", milestone: "M5", built: true },
  { id: "S09", title: "Receipts", path: "/banking/receipts", purpose: "Uploaded and emailed receipts waiting for review", milestone: "M7" },
  { id: "S10", title: "Reconcile", path: "/reconcile", purpose: "Pick an account and enter the statement's ending balance", milestone: "M6", built: true },
  { id: "S11", title: "Reconcile account", path: "/reconcile/[id]", purpose: "Tick cleared items until the difference is zero", milestone: "M6", built: true },
  { id: "S12", title: "Reconciliation history", path: "/reconcile/history", purpose: "Past reconciliations and their reports", milestone: "M6", built: true },
  { id: "S13", title: "Chart of accounts", path: "/accounting/accounts", purpose: "Every account and its balance", milestone: "M1", built: true },
  { id: "S14", title: "New account", path: "/accounting/accounts/new", purpose: "Create or edit an account", milestone: "M2", built: true },
  { id: "S15", title: "Account register", path: "/accounting/accounts/[id]/register", purpose: "Ledger lines for one account with a running balance", milestone: "M2", built: true },
  { id: "S16", title: "Customers", path: "/sales/customers", purpose: "Customers and what they owe", milestone: "M3", built: true },
  { id: "S17", title: "Customer", path: "/sales/customers/[id]", purpose: "One customer's transactions and details", milestone: "M3", built: true },
  { id: "S18", title: "New customer", path: "/sales/customers/new", purpose: "Add a customer", milestone: "M3", built: true },
  { id: "S19", title: "Products and services", path: "/sales/products", purpose: "Things you sell and buy", milestone: "M3", built: true },
  { id: "S20", title: "New product or service", path: "/sales/products/new", purpose: "Define an item, its price and accounts", milestone: "M3", built: true },
  { id: "S21", title: "Invoice", path: "/sales/invoices/new", purpose: "Bill a customer", milestone: "M1", built: true },
  { id: "S22", title: "Invoice (customer view)", path: "/pay/[token]", purpose: "What your customer sees, and where they pay", milestone: "M3", built: true },
  { id: "S23", title: "Estimate", path: "/sales/estimates/new", purpose: "Send a quote that can become an invoice", milestone: "M7", built: true },
  { id: "S24", title: "Receive payment", path: "/sales/payments/new", purpose: "Apply money received to open invoices", milestone: "M1", built: true },
  { id: "S25", title: "Sales receipt", path: "/sales/receipts/new", purpose: "Record a sale paid on the spot", milestone: "M3", built: true },
  { id: "S26", title: "Credit memo", path: "/sales/credit-memos/new", purpose: "Reduce what a customer owes, or refund them", milestone: "M3", built: true },
  { id: "S27", title: "Sales", path: "/sales", purpose: "Every invoice, payment and sales document", milestone: "M1", built: true },
  { id: "S28", title: "Vendors", path: "/expenses/vendors", purpose: "Who you pay and what you owe them", milestone: "M4", built: true },
  { id: "S29", title: "Vendor", path: "/expenses/vendors/[id]", purpose: "One vendor's transactions and details", milestone: "M4", built: true },
  { id: "S30", title: "Bill", path: "/expenses/bills/new", purpose: "Record money you owe a vendor", milestone: "M4", built: true },
  { id: "S31", title: "Pay bills", path: "/expenses/pay-bills", purpose: "Pay several bills at once", milestone: "M4", built: true },
  { id: "S32", title: "Expense", path: "/expenses/expenses/new", purpose: "Record money already spent", milestone: "M4", built: true },
  { id: "S33", title: "Vendor credit", path: "/expenses/vendor-credits/new", purpose: "Record a credit from a vendor", milestone: "M4", built: true },
  { id: "S34", title: "Purchase order", path: "/expenses/purchase-orders/new", purpose: "Order from a vendor", milestone: "M8" },
  { id: "S35", title: "Journal entry", path: "/accounting/journal-entries/new", purpose: "Manual debits and credits", milestone: "M2", built: true },
  { id: "S36", title: "Transfer", path: "/accounting/transfers/new", purpose: "Move money between your accounts", milestone: "M2", built: true },
  { id: "S37", title: "Bank deposit", path: "/sales/deposits/new", purpose: "Group received payments into one deposit", milestone: "M3", built: true },
  { id: "S38", title: "Recurring transactions", path: "/settings/recurring", purpose: "Templates that run on a schedule", milestone: "M7" },
  { id: "S39", title: "Reports", path: "/reports", purpose: "Find a report", milestone: "M1", built: true },
  { id: "S40", title: "Report", path: "/reports/[key]", purpose: "Read, slice and export a report", milestone: "M1", built: true },
  { id: "S41", title: "Sales tax", path: "/taxes", purpose: "What you owe each tax agency and when", milestone: "M7", built: true },
  { id: "S42", title: "Sales tax setup", path: "/taxes/setup", purpose: "Agencies, rates and combined rates", milestone: "M7", built: true },
  { id: "S43", title: "Settings", path: "/settings", purpose: "Company details, preferences and closing the books", milestone: "M2", built: true },
  { id: "S44", title: "Invoice styles", path: "/settings/form-styles", purpose: "Logo, colours and fields on your documents", milestone: "M7" },
  { id: "S45", title: "Users", path: "/settings/users", purpose: "Who can use these books and what they can do", milestone: "M7" },
  { id: "S46", title: "Audit log", path: "/settings/audit-log", purpose: "Every change, who made it and when", milestone: "M2", built: true },
  { id: "S47", title: "Import data", path: "/settings/import", purpose: "Bring in customers, vendors, items or accounts from a file", milestone: "M7" },
  { id: "S48", title: "Budgets", path: "/reports/budgets", purpose: "Plan against actuals", milestone: "M8" },
  { id: "S49", title: "Projects", path: "/projects", purpose: "Income and costs per job", milestone: "M8" },
  { id: "S50", title: "Classes and locations", path: "/settings/lists/classes", purpose: "Tags for slicing reports", milestone: "M8" },
  { id: "S51", title: "Lists", path: "/settings/lists", purpose: "Terms, payment methods and other lists", milestone: "M7" },
  { id: "S52", title: "Attachments", path: "/settings/lists/attachments", purpose: "Every uploaded document", milestone: "M4", built: true },
  { id: "S53", title: "Time entry", path: "/time/new", purpose: "Record billable hours", milestone: "M8" },
  { id: "S54", title: "Inventory adjustment", path: "/inventory/adjustments/new", purpose: "Correct quantities on hand", milestone: "M8" },
  { id: "S55", title: "Statements", path: "/sales/statements/new", purpose: "Send customers a statement of their account", milestone: "M7", built: true },
  { id: "S56", title: "Mileage", path: "/expenses/mileage", purpose: "Business trips and what they're worth", milestone: "M8", built: true },
  { id: "S58", title: "Snap a receipt", path: "/expenses/receipt", purpose: "A quick expense from a photo of the receipt", milestone: "M8", built: true },
  { id: "S59", title: "Automatic emails", path: "/settings/automation", purpose: "Overdue reminders and estimated tax reminders", milestone: "M8", built: true },
  { id: "S60", title: "Recurring transactions", path: "/settings/recurring", purpose: "Invoices, expenses and bills made on a schedule", milestone: "M8", built: true },
  { id: "S61", title: "Import from a spreadsheet", path: "/settings/import", purpose: "Customers, vendors and products from a CSV", milestone: "M8", built: true },
  { id: "S62", title: "Users", path: "/settings/users", purpose: "Invite people, change roles, remove access", milestone: "M8", built: true },
  { id: "S63", title: "Join a company", path: "/invite", purpose: "Accept an emailed invitation", milestone: "M8", built: true },
  { id: "S64", title: "1099 summary", path: "/expenses/vendors/1099", purpose: "Vendor payments that need a 1099-NEC", milestone: "M8", built: true },
  { id: "S65", title: "Invoice style", path: "/settings/invoice-style", purpose: "Brand colour, what shows, footer", milestone: "M8", built: true },
  { id: "S66", title: "Purchase orders", path: "/expenses/purchase-orders", purpose: "Orders to vendors, low stock", milestone: "M8", built: true },
  { id: "S67", title: "New purchase order", path: "/expenses/purchase-orders/new", purpose: "Order products from a vendor", milestone: "M8", built: true },
  { id: "S68", title: "Jobs", path: "/expenses/jobs", purpose: "Profit by job", milestone: "M8", built: true },
  { id: "S69", title: "Cash-flow forecast", path: "/reports/cash-flow-forecast", purpose: "Bank balance over the next 30 to 90 days", milestone: "M8", built: true },
  { id: "S70", title: "Close the month", path: "/accounting/close", purpose: "Month-end checklist and locking the period", milestone: "M8", built: true },
  { id: "S71", title: "Inbox", path: "/expenses/inbox", purpose: "Bills and receipts emailed in", milestone: "M8", built: true },
  { id: "S72", title: "Server setup", path: "/settings/server", purpose: "Self-hosting checklist for the server's owner", milestone: "M8", built: true },
  { id: "S73", title: "Square loans", path: "/banking/square-loans", purpose: "What you borrowed from Square and what’s left to repay", milestone: "M8", built: true },
  { id: "S74", title: "Stock", path: "/stock", purpose: "What each shop has on hand", milestone: "M8", built: true },
  { id: "S75", title: "Scan stock", path: "/stock/scan", purpose: "Scan labels and packages to add, take out or count", milestone: "M8", built: true },
  { id: "S76", title: "Stock item", path: "/stock/[id]", purpose: "One item's barcodes, count and history", milestone: "M8", built: true },
  { id: "S77", title: "New stock item", path: "/stock/new", purpose: "Add something you keep", milestone: "M8", built: true },
  { id: "S78", title: "Print labels", path: "/stock/labels", purpose: "Barcode labels for a Nelko printer", milestone: "M8", built: true },
  { id: "S79", title: "Square sales and stock", path: "/stock/square", purpose: "What each Square item uses up", milestone: "M8", built: true },
  { id: "S80", title: "Shopping list", path: "/stock/shopping", purpose: "What to buy, grouped by where it's bought", milestone: "M8", built: true },
  { id: "S81", title: "Profit per item", path: "/stock/profit", purpose: "What each Square item earns after what it uses up", milestone: "M8", built: true },
  { id: "S82", title: "Best sellers", path: "/reports/best-sellers", purpose: "What sells most, at which shop and when", milestone: "M8", built: true },
  { id: "S83", title: "This year against last", path: "/reports/seasonal", purpose: "Sales month by month against last year", milestone: "M8", built: true },
  { id: "S84", title: "Website menu", path: "/stock/menu", purpose: "Show on the shop's own website what's in stock", milestone: "M8", built: true },
  { id: "S85", title: "Checklists", path: "/checklists", purpose: "Today's opening and closing jobs at each shop", milestone: "M8", built: true },
  { id: "S86", title: "Checklist", path: "/checklists/runs/[id]", purpose: "Tick jobs and record readings, with who and when", milestone: "M8", built: true },
  { id: "S87", title: "Edit checklists", path: "/checklists/setup", purpose: "The jobs on each list and the range for readings", milestone: "M8", built: true },
  { id: "S88", title: "Past checklists", path: "/checklists/history", purpose: "The record of who did each list, for inspections", milestone: "M8", built: true },
  { id: "S89", title: "Sales and weather", path: "/reports/weather", purpose: "Each day's weather next to its sales, and the week ahead", milestone: "M8", built: true },
  { id: "S90", title: "Alerts", path: "/stock/alerts", purpose: "Email or phone notifications when stock runs out or a reading is off", milestone: "M8", built: true },
  { id: "S91", title: "Stock count", path: "/stock/count", purpose: "Start a shop's weekly count; past counts", milestone: "M8", built: true },
  { id: "S92", title: "Counting", path: "/stock/count/[id]", purpose: "A blind count item by item, then what's short or extra", milestone: "M8", built: true },
  { id: "S93", title: "Temperatures", path: "/checklists/readings", purpose: "Checklist readings charted over time, with a warming warning", milestone: "M8", built: true },
  { id: "S94", title: "Inspection pack", path: "/checklists/report", purpose: "A month of checklists and temperatures to print", milestone: "M8", built: true },
  { id: "S95", title: "Feedback", path: "/feedback", purpose: "Flavor polls, ratings and comments from the QR code at each counter", milestone: "M8", built: true },
  { id: "S96", title: "QR cards", path: "/feedback/print", purpose: "Printable QR code cards for each shop's counter", milestone: "M8", built: true },
  { id: "S97", title: "Catering", path: "/catering", purpose: "Parties and big orders coming up, and the stock they take", milestone: "M8", built: true },
  { id: "S98", title: "New catering order", path: "/catering/new", purpose: "Book an event: customer, date, what's charged, deposit, stock", milestone: "M8", built: true },
  { id: "S99", title: "Catering order", path: "/catering/[id]", purpose: "An event with its deposit and final invoice", milestone: "M8", built: true },
  { id: "S100", title: "Edit catering order", path: "/catering/[id]/edit", purpose: "Change an event's details, lines or stock", milestone: "M8", built: true },
  { id: "S101", title: "Catering form", path: "/catering/form", purpose: "The catering request form for the business's own website", milestone: "M8", built: true },
  { id: "S102", title: "Recipes", path: "/recipes", purpose: "Recipe cards for every drink and sundae, found by name or allergen", milestone: "M8", built: true },
  { id: "S103", title: "Recipe card", path: "/recipes/[id]", purpose: "How one item is made, with its photo and allergens", milestone: "M8", built: true },
  { id: "S104", title: "New recipe card", path: "/recipes/new", purpose: "Add a recipe card", milestone: "M8", built: true },
  { id: "S105", title: "Edit recipe card", path: "/recipes/[id]/edit", purpose: "Change a recipe card", milestone: "M8", built: true },
  { id: "S106", title: "Allergen chart", path: "/recipes/allergens", purpose: "Every item's allergens on one printable chart", milestone: "M8", built: true },
  { id: "S108", title: "Price check", path: "/stock/prices", purpose: "What to charge to keep a margin when stock costs go up", milestone: "M8", built: true },
  { id: "S109", title: "Flavor planner", path: "/stock/planner", purpose: "Which flavors run each month at each shop, and when to order for them", milestone: "M8", built: true },
  { id: "S116", title: "Recipe cost", path: "/recipes/:id/cost", purpose: "What goes into a recipe, its costs and the price it sells for", milestone: "M8", built: true },
  { id: "S117", title: "Recipe costs", path: "/recipes/costs", purpose: "Every recipe's cost and margin, lowest first", milestone: "M8", built: true },
  { id: "S120", title: "Fundraisers", path: "/fundraisers", purpose: "Fundraiser nights: sales in the window, the share to give, paid or not", milestone: "M8", built: true },
  { id: "S121", title: "Fundraiser", path: "/fundraisers/:id", purpose: "One fundraiser's sales, payment and a printable thank-you", milestone: "M8", built: true },
  { id: "S122", title: "Take-home labels", path: "/stock/labels/take-home", purpose: "Pint and quart labels with ingredients, allergens and dates", milestone: "M8", built: true },
  { id: "S123", title: "TV menu board", path: "/board/:token", purpose: "Public: a shop's in-stock menu, full screen on a TV", milestone: "M8", built: true },
  { id: "S124", title: "Catering quote", path: "/q/:token", purpose: "Public: the customer reads a catering quote and accepts or declines it", milestone: "M8", built: true },
  { id: "S125", title: "Events calendar", path: "/reports/events", purpose: "Local events, coming up and how sales went during them", milestone: "M8", built: true },
  { id: "S126", title: "Fundraiser flyer", path: "/fr/:token", purpose: "Public: a fundraiser night's flyer with a QR code", milestone: "M8", built: true },
  { id: "S127", title: "Owner pay planner", path: "/reports/owner-pay", purpose: "How much the owner can safely pay themselves now", milestone: "M8", built: true },
  { id: "S128", title: "Price menu", path: "/stock/price-menu", purpose: "A printable menu with prices from Square, and when to reprint it", milestone: "M8", built: true },
  { id: "S114", title: "Break-even", path: "/reports/break-even", purpose: "Each shop's daily break-even and this month against it; fixed costs and seasons", milestone: "M8", built: true },
  { id: "S115", title: "Off-season planner", path: "/reports/off-season", purpose: "The slow months' shortfall and what to set aside in the busy ones", milestone: "M8", built: true },
  { id: "S107", title: "Training", path: "/training", purpose: "The training list each new person ticks off, and who has finished", milestone: "M8", built: true },
  { id: "S57", title: "Customize profit and loss", path: "/reports/[key]/customize", purpose: "Choose what the profit and loss shows", milestone: "M8", built: true },
];

/** match a URL path to a screen; [param] segments match anything */
export function screenForPath(pathname: string): Screen | undefined {
  const parts = pathname.replace(/\/+$/, "").split("/");
  return SCREENS.find((s) => {
    const p = s.path.split("/");
    return p.length === parts.length && p.every((seg, i) => seg.startsWith("[") || seg === parts[i]);
  });
}

/** shop staff's menu: only their pages (src/lib/auth/staff-pages.ts) */
export const STAFF_NAV: { label?: string; items: { label: string; href: string; icon: string }[] }[] = [
  { items: [
    { label: "Home", href: "/", icon: "home" },
    { label: "Stock", href: "/stock", icon: "boxes" },
    { label: "Checklists", href: "/checklists", icon: "clipboard" },
    { label: "Catering", href: "/catering", icon: "calendar" },
    { label: "Feedback", href: "/feedback", icon: "star" },
    { label: "Recipes", href: "/recipes", icon: "book" },
    { label: "Training", href: "/training", icon: "school" },
  ] },
];

/** the menus list only what works: a page that isn't built yet stays out until it is (test/menus.test.ts) */
export const NAV: { label?: string; items: { label: string; href: string; icon: string }[] }[] = [
  { items: [{ label: "Home", href: "/", icon: "home" }] },
  {
    label: "Money",
    items: [
      { label: "Banking", href: "/banking", icon: "bank" },
      { label: "Sales", href: "/sales", icon: "receipt" },
      { label: "Customers", href: "/sales/customers", icon: "users" },
      { label: "Catering", href: "/catering", icon: "calendar" },
      { label: "Feedback", href: "/feedback", icon: "star" },
      { label: "Fundraisers", href: "/fundraisers", icon: "heart" },
      { label: "Products and services", href: "/sales/products", icon: "package" },
      { label: "Stock", href: "/stock", icon: "boxes" },
      { label: "Checklists", href: "/checklists", icon: "clipboard" },
      { label: "Recipes", href: "/recipes", icon: "book" },
      { label: "Training", href: "/training", icon: "school" },
      { label: "Expenses", href: "/expenses", icon: "file" },
      { label: "Vendors", href: "/expenses/vendors", icon: "truck" },
    ],
  },
  {
    label: "Books",
    items: [
      { label: "Reports", href: "/reports", icon: "chart" },
      { label: "Chart of accounts", href: "/accounting/accounts", icon: "list" },
      { label: "Reconcile", href: "/reconcile", icon: "check" },
      { label: "Close the month", href: "/accounting/close", icon: "close" },
    ],
  },
];

export const CREATE_MENU = [
  { heading: "Customers", items: [
    { label: "Invoice", href: "/sales/invoices/new" }, { label: "Receive payment", href: "/sales/payments/new" },
    { label: "Estimate", href: "/sales/estimates/new" }, { label: "Sales receipt", href: "/sales/receipts/new" },
    { label: "Credit memo", href: "/sales/credit-memos/new" }, { label: "Statement", href: "/sales/statements/new" },
  ] },
  { heading: "Vendors", items: [
    { label: "Snap a receipt", href: "/expenses/receipt" }, { label: "Expense", href: "/expenses/expenses/new" },
    { label: "Paid with my own money", href: "/expenses/expenses/new?paid=own" }, { label: "Bill", href: "/expenses/bills/new" },
    { label: "Pay bills", href: "/expenses/pay-bills" }, { label: "Vendor credit", href: "/expenses/vendor-credits/new" },
    { label: "Purchase order", href: "/expenses/purchase-orders/new" },
    { label: "Scan stock", href: "/stock/scan" },
  ] },
  { heading: "Other", items: [
    { label: "Bank deposit", href: "/sales/deposits/new" }, { label: "Transfer", href: "/accounting/transfers/new" },
    { label: "Journal entry", href: "/accounting/journal-entries/new" },
  ] },
];
