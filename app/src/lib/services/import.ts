import "server-only";
import { ZodError } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { IMPORT_FIELDS, type ImportKind, type ImportMapping } from "@/lib/import/fields";
import { customerInput, saveCustomer, saveItem, type CustomerInput, type ItemInput } from "./sales";
import { saveVendor, vendorInput, type VendorInput } from "./purchases";
import { UserError } from "./lists";

/**
 * Import customers, vendors or products from a spreadsheet's rows. planImport checks every row
 * without saving (the preview); runImport saves the rows that are ready, one at a time, so one bad
 * row never stops the rest. A name you already have is skipped, never overwritten.
 */
export const MAX_IMPORT_ROWS = 2000;
export type RowPlan = { row: number; name: string; status: "new" | "skip" | "error"; message: string | null };
type Ready = RowPlan & { input: CustomerInput | VendorInput | ItemInput };

const truthy = (s: string) => /^(y|yes|true|1|x|checked)$/i.test(s.trim());
function money(raw: string): number | null | "bad" {
  const s = raw.replace(/[$,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (s === "") return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return "bad";
  return Math.round(n * 100);
}
function itemType(raw: string, hasQty: boolean, hasCost: boolean): ItemInput["itemType"] | null {
  const s = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (s === "") return hasQty ? "inventory" : hasCost ? "non_inventory" : "service";
  if (s.startsWith("service")) return "service";
  if (["inventory", "inventorypart", "stock", "stocked"].includes(s)) return "inventory";
  if (["noninventory", "noninventorypart", "product", "goods", "noninventoryitem", "nonstock"].includes(s)) return "non_inventory";
  return null;
}
function friendly(e: unknown): string {
  if (e instanceof UserError) return e.message;
  if (e instanceof ZodError) return e.issues[0].message;
  return "This row couldn't be read";
}

export async function planImport(db: Queryable, companyId: string, kind: ImportKind, rows: string[][], mapping: ImportMapping, today: string): Promise<Ready[]> {
  if (rows.length > MAX_IMPORT_ROWS) throw new UserError(`That's ${rows.length.toLocaleString()} rows. Import up to ${MAX_IMPORT_ROWS.toLocaleString()} at a time.`);
  const nameField = kind === "products" ? "name" : "displayName";
  if ((mapping[nameField] ?? -1) < 0) throw new UserError("Choose the column that has the name");
  const get = (r: string[], key: string) => { const i = mapping[key] ?? -1; return i >= 0 ? (r[i] ?? "").trim() : ""; };
  for (const k of Object.keys(mapping)) if (!IMPORT_FIELDS[kind].some((f) => f.key === k)) delete mapping[k];

  const existing = new Set((kind === "products"
    ? (await db.query<{ n: string }>(`select lower(name) as n from items where company_id = $1`, [companyId])).rows
    : (await db.query<{ n: string }>(`select lower(display_name) as n from contacts where company_id = $1`, [companyId])).rows).map((r) => r.n));
  const accounts = kind === "products"
    ? (await db.query<{ id: string; name: string; account_type: string; system_role: string | null }>(`select id, name, account_type, system_role from accounts where company_id = $1 and is_active`, [companyId])).rows
    : [];
  const byName = (name: string, types: string[]) => accounts.find((a) => a.name.toLowerCase() === name.toLowerCase() && types.includes(a.account_type));
  const INCOME = ["income", "other_income"], EXPENSE = ["expense", "other_expense", "cost_of_goods_sold"];
  const firstOf = (names: string[], types: string[]) => names.map((n) => byName(n, types)).find(Boolean) ?? accounts.find((a) => types.includes(a.account_type));
  const cogs = accounts.find((a) => a.system_role === "cost_of_goods_sold");

  const seen = new Set<string>();
  return rows.map((r, n): Ready => {
    const row = n + 2; // the header is row 1
    const name = get(r, nameField);
    const base = { row, name, status: "error" as const, input: {} as CustomerInput };
    if (!name) return { ...base, message: "No name" };
    const key = name.toLowerCase();
    if (existing.has(key)) return { ...base, status: "skip", message: "Already in your list" };
    if (seen.has(key)) return { ...base, status: "skip", message: "Repeated in this file" };
    try {
      let input: CustomerInput | VendorInput | ItemInput;
      if (kind === "products") {
        const price = money(get(r, "price")), cost = money(get(r, "cost"));
        if (price === "bad") return { ...base, message: `Price "${get(r, "price")}" isn't an amount` };
        if (cost === "bad") return { ...base, message: `Cost "${get(r, "cost")}" isn't an amount` };
        const qtyRaw = get(r, "qtyOnHand").replace(/,/g, "");
        const qty = qtyRaw === "" ? null : Number(qtyRaw);
        if (qty != null && (!Number.isFinite(qty) || qty < 0)) return { ...base, message: `Quantity "${qtyRaw}" isn't a number` };
        const type = itemType(get(r, "type"), qty != null && qty > 0, cost != null);
        if (!type) return { ...base, message: `Type "${get(r, "type")}" should be Service, Non-inventory or Inventory` };
        const incName = get(r, "incomeAccount"), expName = get(r, "expenseAccount");
        const income = incName ? byName(incName, INCOME) : type === "service" ? firstOf(["Service income", "Sales"], INCOME) : firstOf(["Product sales", "Sales"], INCOME);
        if (!income) return { ...base, message: incName ? `No income account called "${incName}"` : "Add an income account first" };
        const buys = type === "inventory" || cost != null || !!expName;
        const expense = !buys ? null : expName ? byName(expName, EXPENSE) : type === "inventory" ? cogs : firstOf(["Product orders", "Cost of goods sold"], EXPENSE);
        if (buys && !expense) return { ...base, message: expName ? `No expense account called "${expName}"` : "Add a cost of goods sold account first" };
        input = {
          itemType: type, name, sku: get(r, "sku") || null, salesDescription: get(r, "salesDescription") || null,
          unitPriceCents: price != null ? String(price) : null, incomeAccountId: income.id,
          purchaseCostCents: cost != null ? String(cost) : null, expenseAccountId: expense?.id ?? null,
          startQty: type === "inventory" ? qty : null, startDate: type === "inventory" && qty ? today : null,
        } satisfies ItemInput;
      } else {
        const contact = {
          displayName: name, companyName: get(r, "companyName"), givenName: get(r, "givenName"), familyName: get(r, "familyName"),
          emails: get(r, "email"), phone: get(r, "phone"), notes: get(r, "notes"),
        };
        const addr = { line1: get(r, "line1"), line2: get(r, "line2"), city: get(r, "city"), region: get(r, "region"), postal: get(r, "postal"), country: get(r, "country") };
        if (kind === "customers") { input = { ...contact, billingAddress: addr }; customerInput.parse(input); }
        else { input = { ...contact, address: addr, accountNo: get(r, "accountNo"), track1099: truthy(get(r, "track1099")) }; vendorInput.parse(input); }
      }
      seen.add(key);
      return { row, name, status: "new", message: null, input };
    } catch (e) {
      return { ...base, message: friendly(e) };
    }
  });
}

export async function runImport(db: Db, companyId: string, kind: ImportKind, rows: string[][], mapping: ImportMapping, today: string) {
  const plan = await planImport(db, companyId, kind, rows, mapping, today);
  let created = 0;
  const problems: RowPlan[] = [];
  for (const p of plan) {
    if (p.status === "skip") continue;
    if (p.status === "error") { problems.push(p); continue; }
    try {
      if (kind === "customers") await saveCustomer(db, companyId, null, p.input as CustomerInput);
      else if (kind === "vendors") await saveVendor(db, companyId, null, p.input as VendorInput);
      else await saveItem(db, companyId, null, p.input as ItemInput);
      created++;
    } catch (e) {
      problems.push({ row: p.row, name: p.name, status: "error", message: friendly(e) });
    }
  }
  return { created, skipped: plan.filter((p) => p.status === "skip").length, problems };
}

/** the preview without the inputs */
export const publicPlan = (plan: Ready[]): RowPlan[] => plan.map(({ row, name, status, message }) => ({ row, name, status, message }));
