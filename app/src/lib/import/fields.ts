/**
 * Spreadsheet import: what each kind of list has, and how to recognize its columns in a CSV from
 * another app (QuickBooks, Wave, Xero, a hand-made sheet). Pure: used by the import screen to guess
 * the column mapping and by the server, which checks everything again.
 */
export const IMPORT_KINDS = ["customers", "vendors", "products"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export type ImportField = { key: string; label: string; required?: boolean; aliases: string[] };

const contactFields = (who: string): ImportField[] => [
  { key: "displayName", label: "Name", required: true, aliases: ["name", "display name", who, `${who} name`, "full name", "customer/vendor", "contact"] },
  { key: "companyName", label: "Company", aliases: ["company", "company name", "business", "business name", "organization"] },
  { key: "givenName", label: "First name", aliases: ["first name", "first", "given name"] },
  { key: "familyName", label: "Last name", aliases: ["last name", "last", "surname", "family name"] },
  { key: "email", label: "Email", aliases: ["email", "e-mail", "email address", "emails", "main email"] },
  { key: "phone", label: "Phone", aliases: ["phone", "phone number", "telephone", "mobile", "cell", "main phone"] },
  { key: "line1", label: "Street", aliases: ["street", "address", "address 1", "address line 1", "street address", "billing address", "billing street", "address1"] },
  { key: "line2", label: "Street line 2", aliases: ["address 2", "address line 2", "address2", "suite", "unit"] },
  { key: "city", label: "City", aliases: ["city", "town", "billing city"] },
  { key: "region", label: "State", aliases: ["state", "province", "region", "billing state", "st"] },
  { key: "postal", label: "ZIP", aliases: ["zip", "zip code", "postal code", "postcode", "billing zip", "postal"] },
  { key: "country", label: "Country", aliases: ["country", "billing country"] },
  { key: "notes", label: "Notes", aliases: ["notes", "note", "memo", "comments"] },
];

export const IMPORT_FIELDS: Record<ImportKind, ImportField[]> = {
  customers: contactFields("customer"),
  vendors: [
    ...contactFields("vendor"),
    { key: "accountNo", label: "Account number", aliases: ["account number", "account no", "account #", "acct"] },
    { key: "track1099", label: "Gets a 1099", aliases: ["1099", "track 1099", "1099 vendor", "eligible for 1099"] },
  ],
  products: [
    { key: "name", label: "Name", required: true, aliases: ["name", "product", "product name", "item", "item name", "product/service", "service"] },
    { key: "type", label: "Type", aliases: ["type", "item type", "kind"] },
    { key: "sku", label: "SKU", aliases: ["sku", "item code", "code", "part number"] },
    { key: "salesDescription", label: "Description", aliases: ["description", "sales description", "details"] },
    { key: "price", label: "Price", aliases: ["price", "sales price", "rate", "unit price", "sales price/rate", "selling price"] },
    { key: "cost", label: "Cost", aliases: ["cost", "purchase cost", "unit cost"] },
    { key: "incomeAccount", label: "Income account", aliases: ["income account", "account", "sales account"] },
    { key: "expenseAccount", label: "Expense account", aliases: ["expense account", "cost account", "purchase account", "cogs account"] },
    { key: "qtyOnHand", label: "Quantity on hand", aliases: ["quantity on hand", "qty on hand", "quantity", "qty", "stock", "on hand"] },
  ],
};

export const KIND_LABEL: Record<ImportKind, { one: string; many: string }> = {
  customers: { one: "customer", many: "customers" },
  vendors: { one: "vendor", many: "vendors" },
  products: { one: "product or service", many: "products and services" },
};

/** field key → column index (or -1), guessed from the header row */
export type ImportMapping = Record<string, number>;
const norm = (s: string) => s.toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
export function guessImportMapping(kind: ImportKind, header: string[]): ImportMapping {
  const h = header.map(norm);
  const used = new Set<number>();
  const m: ImportMapping = {};
  for (const f of IMPORT_FIELDS[kind]) {
    const aliases = [f.label, ...f.aliases].map(norm);
    let i = h.findIndex((x, n) => !used.has(n) && aliases.includes(x));
    if (i < 0) i = h.findIndex((x, n) => !used.has(n) && x !== "" && aliases.some((a) => a.length > 3 && x.startsWith(a)));
    m[f.key] = i;
    if (i >= 0) used.add(i);
  }
  return m;
}

/** a blank sheet with the columns, for people starting from scratch */
export function templateCsv(kind: ImportKind): string {
  const cols = IMPORT_FIELDS[kind].map((f) => f.label);
  const example: Record<ImportKind, string[]> = {
    customers: ["Smith Farms", "Smith Farms LLC", "Jo", "Smith", "jo@example.com", "555-0100", "12 Main St", "", "Springfield", "IL", "62701", "USA", ""],
    vendors: ["Valley Propane", "", "", "", "orders@example.com", "555-0199", "400 Depot Rd", "", "Springfield", "IL", "62702", "USA", "", "A-1001", "no"],
    products: ["Propane refill", "Non-inventory", "PR-20", "20 lb tank refill", "24.99", "12.50", "Product sales", "Product orders", ""],
  };
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [cols, example[kind]].map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}
