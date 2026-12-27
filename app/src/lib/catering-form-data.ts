import "server-only";
import type { Queryable } from "@/lib/db/core";
import { listContacts } from "@/lib/services/lists";
import { listItemsFull } from "@/lib/services/sales";
import { listStock } from "@/lib/services/stock";
import { listLocations } from "@/lib/services/locations";

/** what the catering order form chooses from */
export async function orderFormOptions(db: Queryable, companyId: string, today: string) {
  const [customers, items, stock, locations] = await Promise.all([
    listContacts(db, companyId, { kind: "customer", today }), listItemsFull(db, companyId), listStock(db, companyId), listLocations(db, companyId),
  ]);
  return {
    customers: customers.map((c) => ({ id: c.id, name: c.display_name })),
    products: items.filter((i) => i.income_account_id && i.item_type !== "bundle").map((i) => ({ id: i.id, name: i.name, price_cents: i.unit_price_cents == null ? null : Math.round(Number(i.unit_price_cents)) })),
    stockItems: stock.map((s) => ({ id: s.id, name: s.name, unit: s.unit })),
    locations: locations.filter((l) => l.is_active).map((l) => ({ id: l.id, name: l.name })),
  };
}
