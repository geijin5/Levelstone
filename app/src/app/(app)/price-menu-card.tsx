import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { priceMenu } from "@/lib/services/price-menu";
import { Banner } from "@/components/ui";

/** on Home: a printed price menu whose Square prices have changed since */
export async function PriceMenuCard() {
  const { db, company } = await appContext();
  if (!can(company.role, "write")) return null;
  const has = (await db.query(`select 1 from price_menus where company_id = $1 and printed_hash is not null`, [company.id])).rows.length;
  if (!has) return null;
  const m = await priceMenu(db, company.id).catch(() => null);
  if (!m?.changes.length) return null;
  return (
    <div className="mb-6">
      <Banner tone="warning" title={`Time to reprint your price menu: ${m.changes.length} ${m.changes.length === 1 ? "price has" : "prices have"} changed in Square`}>
        <Link href="/stock/price-menu" className="text-accent underline">Open the price menu</Link>
      </Banner>
    </div>
  );
}
