import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createInvoice } from "@/lib/services/transactions";
import { saveCustomer, saveItem } from "@/lib/services/sales";
import { searchAmount, searchBooks } from "@/lib/services/search";

let base: BaseDb;
let db: Db;
let co: string;
let other: string;

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Search Books", timezone: "America/Chicago" });
  const income = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  const cust = await saveCustomer(db, co, null, { displayName: "Harbor Bakery", emails: "orders@harbor.test", phone: "555-9142" });
  const item = await saveItem(db, co, null, { itemType: "service", name: "Window cleaning", sku: "WC-9", unitPriceCents: "3750", incomeAccountId: income });
  await createInvoice(db, co, { customerId: cust, txnDate: "2026-11-01", dueDate: "2026-12-01", docNumber: "7781", customerMemo: "Thanks for the croissants", lines: [{ itemId: item, qty: "3", rateCents: "1250" }] });
  // 2,000 vendors: pickers and search must find the last one, not a cut-off list (fixes.md #7)
  await db.query(`insert into contacts (company_id, kind, display_name) select $1, 'vendor', 'Vendor ' || lpad(g::text, 4, '0') from generate_series(1, 2000) g`, [co]);
  // someone else's books never show
  const db2 = asUser(base, await makeUser(base));
  other = await createCompany(db2, { name: "Other Books", timezone: "UTC" });
  await saveCustomer(db2, other, null, { displayName: "Harbor Secret" });
});

describe("global search (S04)", () => {
  it("finds a customer by name, email or phone, and only in these books", async () => {
    for (const q of ["harbor", "orders@harbor", "9142"]) {
      const g = await searchBooks(db, co, q);
      expect(g.find((x) => x.key === "contacts")?.hits.map((h) => h.title), q).toEqual(["Harbor Bakery"]);
    }
  });
  it("finds a transaction by number, memo, customer and amount", async () => {
    for (const q of ["7781", "croissants", "Harbor", "37.50", "$37.50"]) {
      const t = (await searchBooks(db, co, q)).find((x) => x.key === "transactions");
      expect(t?.hits[0]?.title, q).toBe("Invoice 7781 · Harbor Bakery");
      expect(t?.hits[0]?.href).toMatch(/^\/sales\/invoices\//);
    }
  });
  it("finds products by SKU and accounts by name", async () => {
    expect((await searchBooks(db, co, "wc-9")).find((x) => x.key === "items")?.hits[0].title).toBe("Window cleaning");
    expect((await searchBooks(db, co, "service income")).find((x) => x.key === "accounts")?.hits[0].title).toMatch(/Service income/);
  });
  it("caps a big group and says so, and still finds the 2,000th vendor by name", async () => {
    const all = (await searchBooks(db, co, "vendor")).find((x) => x.key === "contacts")!;
    expect(all.hits).toHaveLength(25);
    expect(all.more).toBe(true);
    expect((await searchBooks(db, co, "Vendor 2000")).find((x) => x.key === "contacts")?.hits.map((h) => h.title)).toEqual(["Vendor 2000"]);
  });
  it("treats % and _ as text, and an empty box as nothing", async () => {
    expect(await searchBooks(db, co, "%")).toEqual([]);
    expect(await searchBooks(db, co, "   ")).toEqual([]);
  });
  it("reads amounts only from things that look like amounts", () => {
    expect(searchAmount("37.5")).toBe(3750);
    expect(searchAmount("$1,200")).toBe(120000);
    expect(searchAmount("-12")).toBe(1200);
    expect(searchAmount("7781")).toBe(778100);
    expect(searchAmount("12.345")).toBeNull();
    expect(searchAmount("abc")).toBeNull();
  });
});
