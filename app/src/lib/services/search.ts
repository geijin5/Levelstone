import type { Queryable } from "@/lib/db/core";
import { parseMoney } from "@/components/ui/format";
import { TYPE_LABEL, txnHref } from "@/lib/util/txn-labels";

/**
 * Global search (S04): one box for transactions, customers and vendors, products, accounts and
 * bank lines. Text matches names, numbers, memos and notes; a number also matches amounts (a
 * total of 37.50, or a bank line of in or out 37.50). Each group is capped, and says when it is.
 */
export type SearchHit = { id: string; title: string; detail: string; date: string | null; cents: number | null; href: string };
export type SearchGroup = { key: "transactions" | "contacts" | "items" | "accounts" | "bank"; title: string; hits: SearchHit[]; more: boolean };

const CAP = 25;
const esc = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);

/** what a search box string means as an amount, if anything ("37.5", "$1,200", "-12") */
export function searchAmount(q: string): number | null {
  const t = q.trim();
  if (!/^[($-]*\$?[\d,]+(\.\d{1,2})?\)?$/.test(t)) return null;
  const c = parseMoney(t);
  return c == null || c === 0 ? null : Math.abs(c);
}

export async function searchBooks(db: Queryable, companyId: string, raw: string): Promise<SearchGroup[]> {
  const q = raw.trim().slice(0, 100);
  if (q.length < 1) return [];
  const like = `%${esc(q)}%`;
  const cents = searchAmount(q);

  const [txns, contacts, items, accounts, bank] = await Promise.all([
    db.query<{ id: string; txn_type: string; doc_number: string | null; txn_date: string; total_cents: number; name: string | null; memo: string | null; voided: boolean; status: string }>(
      `select t.id, t.txn_type, t.doc_number, t.txn_date::text, t.total_cents, c.display_name as name,
              coalesce(nullif(t.customer_memo, ''), nullif(t.private_note, '')) as memo, t.voided_at is not null as voided, t.status
         from transactions t left join contacts c on c.id = t.contact_id
        where t.company_id = $1 and t.txn_type <> 'statement'
          and (t.doc_number ilike $2 or c.display_name ilike $2 or t.customer_memo ilike $2 or t.private_note ilike $2
               or t.details->>'ref_no' ilike $2
               or ($3::bigint is not null and t.total_cents = $3::bigint)
               or exists (select 1 from transaction_lines l where l.transaction_id = t.id and l.description ilike $2))
        order by (t.doc_number ilike $4) desc, t.txn_date desc, t.created_at desc
        limit ${CAP + 1}`,
      [companyId, like, cents, esc(q)],
    ),
    db.query<{ id: string; kind: string; display_name: string; company_name: string | null; email: string | null; phone: string | null; is_active: boolean }>(
      `select id, kind, display_name, company_name, emails[1] as email, phone, is_active from contacts
        where company_id = $1 and anonymized_at is null
          and (display_name ilike $2 or company_name ilike $2 or array_to_string(emails, ' ') ilike $2 or phone ilike $2
               or concat_ws(' ', given_name, family_name) ilike $2 or account_number ilike $2)
        order by is_active desc, (display_name ilike $3) desc, lower(display_name)
        limit ${CAP + 1}`,
      [companyId, like, `${esc(q)}%`],
    ),
    db.query<{ id: string; name: string; sku: string | null; item_type: string; unit_price_cents: string | null; is_active: boolean }>(
      `select id, name, sku, item_type, unit_price_cents::text, is_active from items
        where company_id = $1 and item_type <> 'category' and (name ilike $2 or sku ilike $2 or sales_description ilike $2)
        order by is_active desc, lower(name) limit ${CAP + 1}`,
      [companyId, like],
    ),
    db.query<{ id: string; name: string; number: string | null; account_type: string; is_active: boolean }>(
      `select id, name, number, account_type, is_active from accounts
        where company_id = $1 and (name ilike $2 or number ilike $2 or description ilike $2)
        order by is_active desc, lower(name) limit ${CAP + 1}`,
      [companyId, like],
    ),
    db.query<{ id: string; account_id: string; account: string; posted_date: string; amount_cents: number; description: string; status: string }>(
      `select f.id, b.account_id, a.name as account, f.posted_date::text, f.amount_cents, f.description, f.status
         from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
        where f.company_id = $1 and f.status <> 'removed'
          and (f.description ilike $2 or f.payee_guess ilike $2 or f.bank_memo ilike $2 or ($3::bigint is not null and abs(f.amount_cents) = $3::bigint))
        order by f.posted_date desc limit ${CAP + 1}`,
      [companyId, like, cents],
    ),
  ]);

  const label = (t: string) => TYPE_LABEL[t] ?? t.replace(/_/g, " ");
  const groups: SearchGroup[] = [
    {
      key: "transactions", title: "Transactions", more: txns.rows.length > CAP,
      hits: txns.rows.slice(0, CAP).map((t) => ({
        id: t.id, href: txnHref(t.txn_type, t.id), date: t.txn_date, cents: Number(t.total_cents),
        title: `${label(t.txn_type)}${t.doc_number ? ` ${t.doc_number}` : ""}${t.name ? ` · ${t.name}` : ""}`,
        detail: [t.voided ? "Voided" : t.status === "draft" ? "Draft" : null, t.memo?.slice(0, 120)].filter(Boolean).join(" · "),
      })),
    },
    {
      key: "contacts", title: "Customers and vendors", more: contacts.rows.length > CAP,
      hits: contacts.rows.slice(0, CAP).map((c) => ({
        id: c.id, date: null, cents: null,
        href: c.kind === "vendor" ? `/expenses/vendors/${c.id}` : `/sales/customers/${c.id}`,
        title: c.display_name,
        detail: [c.kind === "vendor" ? "Vendor" : c.kind === "employee" ? "Employee" : "Customer", c.company_name, c.email, c.phone, c.is_active ? null : "Inactive"].filter(Boolean).join(" · "),
      })),
    },
    {
      key: "items", title: "Products and services", more: items.rows.length > CAP,
      hits: items.rows.slice(0, CAP).map((i) => ({
        id: i.id, href: `/sales/products/${i.id}/edit`, date: null, cents: i.unit_price_cents == null ? null : Math.round(Number(i.unit_price_cents)),
        title: i.name, detail: [i.sku && `SKU ${i.sku}`, i.item_type === "service" ? "Service" : i.item_type === "inventory" ? "Inventory" : "Product", i.is_active ? null : "Inactive"].filter(Boolean).join(" · "),
      })),
    },
    {
      key: "accounts", title: "Accounts", more: accounts.rows.length > CAP,
      hits: accounts.rows.slice(0, CAP).map((a) => ({
        id: a.id, href: `/accounting/accounts/${a.id}/register`, date: null, cents: null,
        title: a.number ? `${a.number} ${a.name}` : a.name, detail: [a.account_type.replace(/_/g, " "), a.is_active ? null : "Inactive"].filter(Boolean).join(" · "),
      })),
    },
    {
      key: "bank", title: "Bank lines", more: bank.rows.length > CAP,
      hits: bank.rows.slice(0, CAP).map((f) => ({
        id: f.id, date: f.posted_date, cents: Number(f.amount_cents),
        href: `/banking?${new URLSearchParams({ account: f.account_id, tab: f.status === "for_review" ? "for_review" : f.status === "excluded" ? "excluded" : "categorized", q: f.description.slice(0, 100) })}`,
        title: f.description, detail: `${f.account} · ${f.status === "for_review" ? "For review" : f.status === "excluded" ? "Excluded" : "Added to the books"}`,
      })),
    },
  ];
  return groups.filter((g) => g.hits.length > 0);
}
