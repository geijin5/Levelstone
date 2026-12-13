import type { Queryable } from "@/lib/db/core";
import { readBytes } from "@/lib/storage/files";
import { csvOf } from "@/lib/reports/csv";
import { TYPE_LABEL } from "@/lib/util/txn-labels";
import type { ZipEntry } from "@/lib/util/zip";

/** money as a spreadsheet reads it */
const m = (c: number | string | null | undefined) => (c == null || c === "" ? "" : (Number(c) / 100).toFixed(2));
const s = (v: unknown) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** every table of a company's books, for the raw copy; secrets and storage internals are left out */
const TABLES = [
  "accounts", "terms", "payment_methods", "classes", "locations", "tax_agencies", "tax_rates", "tax_codes", "tax_code_rates",
  "contacts", "items", "bundle_components", "jobs", "recurring_templates", "form_styles",
  "transactions", "transaction_lines", "ledger_entries", "transaction_links",
  "bank_accounts", "bank_rules", "bank_feed_txns", "bank_feed_matches", "reconciliations", "cleared_items",
  "loans", "loan_transactions",
  "tax_returns", "attachments", "attachment_links", "time_activities", "trips", "budgets", "budget_lines", "saved_reports",
];
const HIDDEN = /(_enc|_hash|token|secret|password|storage_path|^tax_id$|^public_token)/;

export type ExportOptions = { includeAudit: boolean; includeFiles: boolean; emails?: Map<string, string> };

async function rows<T>(db: Queryable, sql: string, params: unknown[]) {
  return (await db.query<T & Record<string, unknown>>(sql, params)).rows;
}

/**
 * Everything in the books, as the files of one zip: plain CSVs to read, the raw tables to rebuild
 * from, and the attached files. Read with the person's own connection, so row security still decides.
 */
export async function* exportBooks(db: Queryable, companyId: string, opts: ExportOptions): AsyncGenerator<ZipEntry> {
  const co = (await rows<{ name: string; home_currency: string; timezone: string; today: string }>(db,
    `select name, home_currency, timezone, (now() at time zone timezone)::date::text as today from companies where id = $1`, [companyId]))[0];
  const now = new Date();
  const file = (name: string, table: string[][]): ZipEntry => ({ name, data: Buffer.from(csvOf(table), "utf8"), date: now });

  // read me
  yield {
    name: "READ ME.txt", date: now, data: Buffer.from([
      `${co.name}: a copy of the books, made ${co.today}.`, "",
      "Open the CSV files in any spreadsheet. Amounts are in " + co.home_currency + ", with a minus sign for money out or a credit.", "",
      "Journal.csv            every debit and credit; it's the whole ledger, and each transaction adds up to zero",
      "Transactions.csv       one row per invoice, bill, expense, deposit, payment and so on",
      "Transaction lines.csv  what each transaction was for, line by line",
      "Chart of accounts.csv  your accounts and their balances on the day of the copy",
      "Customers and vendors.csv, Products and services.csv, Reconciliations.csv, Bank lines.csv",
      opts.includeAudit ? "Audit log.csv          who changed what, and when" : "",
      opts.includeFiles ? "Files/                 receipts and bills attached in the app; Files.csv says what each belongs to" : "",
      "Data/                  every table exactly as stored, for moving the books to another app or back into this one",
      "", "Tax ID numbers, sign-in details and bank connection keys aren't included.", "",
    ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\r\n"), "utf8"),
  };

  const journal = await rows<{ txn_date: string; txn_type: string; doc_number: string | null; account: string; number: string | null; debit_cents: string; credit_cents: string; contact: string | null; memo: string | null; location: string | null; voided: boolean }>(db,
    `select l.txn_date::text, t.txn_type, t.doc_number, a.name as account, a.number, l.debit_cents, l.credit_cents, c.display_name as contact,
            coalesce(nullif(tl.description, ''), nullif(t.customer_memo, ''), t.private_note) as memo, lo.name as location, t.voided_at is not null as voided
       from ledger_entries l join transactions t on t.id = l.transaction_id join accounts a on a.id = l.account_id
       left join transaction_lines tl on tl.id = l.transaction_line_id
       left join contacts c on c.id = t.contact_id left join locations lo on lo.id = t.location_id
      where l.company_id = $1 order by l.txn_date, t.created_at, l.id`, [companyId]);
  yield file("Journal.csv", [["Date", "Type", "No.", "Account no.", "Account", "Debit", "Credit", "Name", "Memo", "Location"],
    ...journal.map((j) => [j.txn_date, TYPE_LABEL[j.txn_type] ?? j.txn_type, j.doc_number ?? "", j.number ?? "", j.account, Number(j.debit_cents) ? m(j.debit_cents) : "", Number(j.credit_cents) ? m(j.credit_cents) : "", j.contact ?? "", j.memo ?? "", j.location ?? ""])]);

  const txns = await rows<{ id: string; txn_date: string; txn_type: string; doc_number: string | null; contact: string | null; account: string | null; total_cents: string; balance_cents: string; status: string; due_date: string | null; memo: string | null; location: string | null; voided_at: string | null }>(db,
    `select t.id, t.txn_date::text, t.txn_type, t.doc_number, c.display_name as contact, a.name as account, t.total_cents, t.balance_cents, t.status,
            t.due_date::text, coalesce(nullif(t.customer_memo, ''), t.private_note) as memo, lo.name as location, t.voided_at::text
       from transactions t left join contacts c on c.id = t.contact_id left join accounts a on a.id = t.account_id left join locations lo on lo.id = t.location_id
      where t.company_id = $1 order by t.txn_date, t.created_at`, [companyId]);
  yield file("Transactions.csv", [["Date", "Type", "No.", "Name", "Account", "Total", "Open balance", "Status", "Due", "Memo", "Location", "Voided", "ID"],
    ...txns.map((t) => [t.txn_date, TYPE_LABEL[t.txn_type] ?? t.txn_type, t.doc_number ?? "", t.contact ?? "", t.account ?? "", m(t.total_cents), m(t.balance_cents), t.status, t.due_date ?? "", t.memo ?? "", t.location ?? "", t.voided_at ? "Yes" : "", t.id])]);

  const lines = await rows<{ transaction_id: string; line_no: number; item: string | null; account: string | null; description: string | null; qty: string | null; rate_cents: string | null; amount_cents: string }>(db,
    `select tl.transaction_id, tl.line_no, i.name as item, a.name as account, tl.description, tl.qty, tl.rate_cents, tl.amount_cents
       from transaction_lines tl left join items i on i.id = tl.item_id left join accounts a on a.id = tl.account_id
      where tl.company_id = $1 order by tl.transaction_id, tl.line_no`, [companyId]);
  yield file("Transaction lines.csv", [["Transaction ID", "Line", "Product or service", "Account", "Description", "Qty", "Rate", "Amount"],
    ...lines.map((l) => [l.transaction_id, String(l.line_no), l.item ?? "", l.account ?? "", l.description ?? "", l.qty ?? "", m(l.rate_cents), m(l.amount_cents)])]);

  const accts = await rows<{ number: string | null; name: string; account_type: string; detail_type: string; parent: string | null; is_active: boolean; balance: string }>(db,
    `select a.number, a.name, a.account_type, a.detail_type, p.name as parent, a.is_active,
            coalesce((select sum(l.debit_cents - l.credit_cents) from ledger_entries l where l.account_id = a.id), 0) as balance
       from accounts a left join accounts p on p.id = a.parent_id where a.company_id = $1 order by a.account_type, coalesce(a.number, ''), lower(a.name)`, [companyId]);
  yield file("Chart of accounts.csv", [["No.", "Name", "Type", "Detail type", "Sub-account of", "Active", "Balance (debit +, credit -)"],
    ...accts.map((a) => [a.number ?? "", a.name, a.account_type, a.detail_type, a.parent ?? "", a.is_active ? "Yes" : "No", m(a.balance)])]);

  const contacts = await rows<{ kind: string; display_name: string; company_name: string | null; emails: string[] | null; phone: string | null; billing_address: unknown; track_1099: boolean; is_active: boolean; notes: string | null }>(db,
    `select kind, display_name, company_name, emails, phone, billing_address, track_1099, is_active, notes from contacts where company_id = $1 order by kind, lower(display_name)`, [companyId]);
  yield file("Customers and vendors.csv", [["Kind", "Name", "Company", "Email", "Phone", "Address", "1099", "Active", "Notes"],
    ...contacts.map((c) => [c.kind, c.display_name, c.company_name ?? "", (c.emails ?? []).join("; "), c.phone ?? "", addr(c.billing_address), c.track_1099 ? "Yes" : "", c.is_active ? "Yes" : "No", c.notes ?? ""])]);

  const items = await rows<{ item_type: string; name: string; sku: string | null; sales_description: string | null; unit_price_cents: string | null; purchase_cost_cents: string | null; qty_on_hand: string | null; is_active: boolean }>(db,
    `select item_type, name, sku, sales_description, unit_price_cents, purchase_cost_cents, qty_on_hand, is_active from items where company_id = $1 order by lower(name)`, [companyId]);
  yield file("Products and services.csv", [["Type", "Name", "SKU", "Description", "Price", "Cost", "On hand", "Active"],
    ...items.map((i) => [i.item_type, i.name, i.sku ?? "", i.sales_description ?? "", m(i.unit_price_cents), m(i.purchase_cost_cents), i.qty_on_hand ?? "", i.is_active ? "Yes" : "No"])]);

  const recs = await rows<{ account: string; statement_end_date: string; beginning_balance_cents: string; ending_balance_cents: string; status: string; completed_at: string | null }>(db,
    `select a.name as account, r.statement_end_date::text, r.beginning_balance_cents, r.ending_balance_cents, r.status, r.completed_at::text
       from reconciliations r join accounts a on a.id = r.account_id where r.company_id = $1 order by a.name, r.statement_end_date`, [companyId]);
  yield file("Reconciliations.csv", [["Account", "Statement ending", "Beginning balance", "Ending balance", "Status", "Finished"],
    ...recs.map((r) => [r.account, r.statement_end_date, m(r.beginning_balance_cents), m(r.ending_balance_cents), r.status, r.completed_at ?? ""])]);

  const bank = await rows<{ account: string; posted_date: string; amount_cents: string; description: string; status: string; resolved_transaction_id: string | null }>(db,
    `select a.name as account, f.posted_date::text, f.amount_cents, f.description, f.status, f.resolved_transaction_id
       from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id
      where f.company_id = $1 order by a.name, f.posted_date, f.id`, [companyId]);
  yield file("Bank lines.csv", [["Account", "Date", "Amount", "Description", "Status", "Transaction ID"],
    ...bank.map((b) => [b.account, b.posted_date, m(b.amount_cents), b.description, b.status, b.resolved_transaction_id ?? ""])]);

  if (opts.includeAudit) {
    const audit = await rows<{ created_at: string; user_id: string | null; entity_type: string; entity_id: string | null; action: string; diff: { old?: Record<string, unknown> | null; new?: Record<string, unknown> | null } | null }>(db,
      `select created_at::text, user_id, entity_type, entity_id, action, diff from audit_events where company_id = $1 order by created_at, id`, [companyId]);
    const clean = (r: Record<string, unknown> | null | undefined) => r && Object.fromEntries(Object.entries(r).filter(([k]) => !HIDDEN.test(k)));
    yield file("Audit log.csv", [["When", "Who", "What", "ID", "Action", "Change"], ...audit.map((a) => [a.created_at, (a.user_id && opts.emails?.get(a.user_id)) ?? a.user_id ?? "", a.entity_type, s(a.entity_id), a.action, a.diff ? s({ old: clean(a.diff.old), new: clean(a.diff.new) }) : ""])]);
  }

  // the raw tables
  const cols = await rows<{ table_name: string; cols: string[] }>(db,
    `select table_name, array_agg(column_name::text order by ordinal_position) as cols from information_schema.columns
      where table_schema = 'public' and table_name = any($1) group by table_name`, [TABLES]);
  for (const t of TABLES) {
    const c = cols.find((x) => x.table_name === t)?.cols.filter((x) => !HIDDEN.test(x));
    if (!c?.length) continue;
    const data = await rows<Record<string, unknown>>(db, `select ${c.map((x) => `"${x}"`).join(", ")} from ${t} where company_id = $1 order by 1`, [companyId]);
    yield file(`Data/${t}.csv`, [c, ...data.map((r) => c.map((k) => s(r[k] instanceof Date ? (r[k] as Date).toISOString() : r[k])))]);
  }

  if (opts.includeFiles) {
    const files = await rows<{ id: string; file_name: string; storage_path: string; created_at: string; linked: string | null }>(db,
      `select a.id, a.file_name, a.storage_path, a.created_at::text,
              string_agg(coalesce(t.txn_type || ' ' || coalesce(t.doc_number, '') || ' ' || t.txn_date::text, ''), '; ') as linked
         from attachments a left join attachment_links l on l.attachment_id = a.id left join transactions t on t.id = l.transaction_id
        where a.company_id = $1 and a.upload_status = 'ready' group by a.id order by a.created_at`, [companyId]);
    const index: string[][] = [["File", "Added", "Attached to"]];
    const used = new Set<string>();
    for (const f of files) {
      const name = unique(used, f.file_name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_") || "file");
      let bytes: Buffer;
      try { bytes = await readBytes(f.storage_path); } catch { index.push([name, f.created_at, "(the file couldn’t be read from storage)"]); continue; }
      index.push([`Files/${name}`, f.created_at, (f.linked ?? "").trim()]);
      yield { name: `Files/${name}`, data: bytes, date: new Date(f.created_at) };
    }
    yield file("Files.csv", index);
  }
}

function unique(used: Set<string>, name: string) {
  let n = name, i = 2;
  const dot = name.lastIndexOf(".");
  while (used.has(n.toLowerCase())) n = dot > 0 ? `${name.slice(0, dot)} (${i++})${name.slice(dot)}` : `${name} (${i++})`;
  used.add(n.toLowerCase());
  return n;
}

function addr(a: unknown): string {
  if (!a || typeof a !== "object") return "";
  const o = a as Record<string, string | undefined>;
  return [o.line1, o.line2, o.city, [o.state, o.postal_code ?? o.zip].filter(Boolean).join(" "), o.country].filter(Boolean).join(", ");
}
