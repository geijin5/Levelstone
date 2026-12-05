-- schema.sql: first migration for the bookkeeping clone (rebuild of QuickBooks Online's core features)
-- Target: Postgres 15+ on Supabase. Generated from replica/recon.md (entities) and replica/features.csv.
--
-- Conventions
--   * every table: id uuid pk, created_at, updated_at (trigger), company_id owner column
--   * money: bigint cents + currency (home currency only for now; multi-currency is out of scope)
--   * instants: timestamptz (UTC). Accounting dates (txn_date, due_date, statement dates) are `date`
--     on purpose: they are calendar days in the company's time zone, not instants. See architecture.md.
--   * statuses: text + check constraint (cheaper to migrate than enums)
--   * access: Postgres RLS on every company table. The server runs each request in a transaction
--     with the user's JWT claims set, so Drizzle queries go through RLS too (see architecture.md).
--   * invariants the database enforces, whatever the app does:
--       1. every transaction's ledger entries balance (deferred constraint trigger)
--       2. nothing on or before the closing date changes without a closing override
--       3. reconciled transactions can't change amount/date/account or be deleted without an explicit flag
--       4. every change to money-bearing tables is written to audit_events

create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- helpers
-- ---------------------------------------------------------------------------

create or replace function set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- company, people, access
-- ---------------------------------------------------------------------------

create table companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  legal_name text,
  ein text,
  address jsonb not null default '{}',
  industry text,
  entity_type text check (entity_type in ('sole_prop','partnership','llc','s_corp','c_corp','nonprofit','other')),
  fiscal_year_start_month smallint not null default 1 check (fiscal_year_start_month between 1 and 12),
  accounting_method text not null default 'accrual' check (accounting_method in ('accrual','cash')),
  home_currency char(3) not null default 'USD',
  timezone text not null default 'America/New_York',
  closing_date date,
  logo_path text,
  settings jsonb not null default '{}',  -- sales/expense/payment preferences (S43)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- secrets live in their own table with RLS on and no policies: only the server (service role) reads them
create table company_secrets (
  company_id uuid primary key references companies(id) on delete cascade,
  closing_password_hash text,            -- argon2id, verified server-side only
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table company_members (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  user_id uuid not null references app_auth.users(id) on delete cascade,
  role text not null check (role in ('admin','standard','accountant','reports_only','time_only')),
  status text not null default 'active' check (status in ('active','removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, user_id)
);
create index on company_members (user_id);

create table invitations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin','standard','accountant','reports_only','time_only')),
  token_hash text not null unique,       -- sha256 of the emailed token
  invited_by uuid references app_auth.users(id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on invitations (company_id);
create index on invitations (invited_by);

-- membership check used by every RLS policy
create or replace function has_company_role(cid uuid, roles text[] default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from company_members m
    where m.company_id = cid
      and m.user_id = app_auth.uid()
      and m.status = 'active'
      and (roles is null or m.role = any (roles))
  );
$$;

-- a signed-in user with no company yet creates one and becomes its admin (F01).
-- Seeding the chart of accounts happens next, in the app, under the new membership.
create or replace function create_company(p_name text, p_timezone text default 'America/New_York')
returns uuid language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if app_auth.uid() is null then raise exception 'not signed in'; end if;
  insert into companies (name, timezone) values (p_name, p_timezone) returning id into cid;
  insert into company_members (company_id, user_id, role) values (cid, app_auth.uid(), 'admin');
  return cid;
end $$;

-- ---------------------------------------------------------------------------
-- chart of accounts and lists
-- ---------------------------------------------------------------------------

create table accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  parent_id uuid references accounts(id) on delete no action,   -- sub-accounts; app checks same type
  name text not null,
  number text,
  account_type text not null check (account_type in (
    'bank','accounts_receivable','other_current_asset','fixed_asset','other_asset',
    'accounts_payable','credit_card','other_current_liability','long_term_liability',
    'equity','income','other_income','cost_of_goods_sold','expense','other_expense')),
  detail_type text not null,
  system_role text check (system_role in (
    'accounts_receivable','accounts_payable','undeposited_funds','opening_balance_equity',
    'retained_earnings','uncategorized_income','uncategorized_expense','uncategorized_asset',
    'sales_discounts','reconciliation_discrepancies','inventory_asset','cost_of_goods_sold',
    'owner_draw','stripe_clearing','sales_tax_payable')),
  description text,
  currency char(3) not null default 'USD',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (company_id, parent_id, name)
);
create index on accounts (company_id, account_type);
create index on accounts (parent_id);
-- one of each system account, except sales tax payable (one per agency)
create unique index accounts_system_role_once on accounts (company_id, system_role)
  where system_role is not null and system_role <> 'sales_tax_payable';
create unique index accounts_number_unique on accounts (company_id, number) where number is not null;

create table terms (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  due_days integer check (due_days >= 0),
  day_of_month_due smallint check (day_of_month_due between 1 and 31),
  discount_percent numeric(5,2),
  discount_days integer,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(due_days, day_of_month_due) = 1),
  unique (company_id, name)
);

create table payment_methods (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  kind text not null default 'other' check (kind in ('cash','check','card','bank_transfer','other')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, name)
);

create table classes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  parent_id uuid references classes(id) on delete no action,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (company_id, parent_id, name)
);
create index on classes (parent_id);

create table locations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  parent_id uuid references locations(id) on delete no action,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (company_id, parent_id, name)
);
create index on locations (parent_id);

-- sales tax (S41, S42)
create table tax_agencies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  liability_account_id uuid not null references accounts(id) on delete no action,
  filing_frequency text not null check (filing_frequency in ('monthly','quarterly','semiannual','annual')),
  start_date date not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, name)
);
create index on tax_agencies (liability_account_id);

create table tax_rates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  agency_id uuid not null references tax_agencies(id) on delete no action,
  name text not null,
  rate_percent numeric(7,4) not null check (rate_percent >= 0 and rate_percent < 100),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on tax_rates (agency_id);
create index on tax_rates (company_id);

create table tax_codes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, name)
);

create table tax_code_rates (   -- combined rates: a code is one or more agency rates
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  tax_code_id uuid not null references tax_codes(id) on delete cascade,
  tax_rate_id uuid not null references tax_rates(id) on delete no action,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tax_code_id, tax_rate_id)
);
create index on tax_code_rates (tax_rate_id);

-- customers, vendors, employees share one name list: display names are unique across all of them,
-- as in the original (recon S18).
create table contacts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  kind text not null check (kind in ('customer','vendor','employee')),
  display_name text not null,
  company_name text,
  given_name text,
  family_name text,
  emails text[] not null default '{}',
  phone text,
  billing_address jsonb not null default '{}',
  shipping_address jsonb not null default '{}',
  terms_id uuid references terms(id) on delete set null,
  payment_method_id uuid references payment_methods(id) on delete set null,
  parent_id uuid references contacts(id) on delete no action,     -- sub-customer / project
  is_project boolean not null default false,
  project_status text check (project_status in ('not_started','in_progress','completed','canceled')),
  taxable boolean not null default true,
  default_tax_code_id uuid references tax_codes(id) on delete set null,
  tax_exemption_reason text,
  tax_id text,                                -- vendor TIN for 1099 (encrypt at rest in app)
  track_1099 boolean not null default false,
  account_number text,
  billing_rate_cents bigint check (billing_rate_cents >= 0),
  notes text,
  is_active boolean not null default true,
  anonymized_at timestamptz,                  -- GDPR-style erasure keeps the ledger intact
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not is_project or (kind = 'customer' and parent_id is not null))
);
create unique index contacts_display_name_unique on contacts (company_id, lower(display_name));
create index on contacts (company_id, kind, is_active);
create index on contacts (parent_id);
create index on contacts (terms_id);
create index on contacts (payment_method_id);
create index on contacts (default_tax_code_id);
create index contacts_name_trgm on contacts using gin (display_name gin_trgm_ops);

create table items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  item_type text not null check (item_type in ('service','non_inventory','inventory','bundle','category')),
  parent_id uuid references items(id) on delete set null,    -- product category
  name text not null,
  sku text,
  sales_description text,
  unit_price_cents numeric(18,4),            -- fractional cents allowed on rates; amounts are bigint
  income_account_id uuid references accounts(id) on delete no action,
  purchase_description text,
  purchase_cost_cents numeric(18,4),
  expense_account_id uuid references accounts(id) on delete no action,
  asset_account_id uuid references accounts(id) on delete no action,
  taxable boolean not null default true,
  qty_on_hand numeric(18,4),
  qty_as_of date,
  reorder_point numeric(18,4),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (item_type <> 'inventory' or (asset_account_id is not null and income_account_id is not null))
);
create unique index items_name_unique on items (company_id, lower(name));
create unique index items_sku_unique on items (company_id, sku) where sku is not null;
create index on items (parent_id);
create index on items (income_account_id);
create index on items (expense_account_id);
create index on items (asset_account_id);
create index items_name_trgm on items using gin (name gin_trgm_ops);

create table bundle_components (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  bundle_id uuid not null references items(id) on delete cascade,
  item_id uuid not null references items(id) on delete no action,
  qty numeric(18,4) not null check (qty > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bundle_id, item_id)
);
create index on bundle_components (item_id);

-- ---------------------------------------------------------------------------
-- transactions: one header table for every form, document lines, posted ledger
-- ---------------------------------------------------------------------------

create table recurring_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  txn_type text not null,
  kind text not null check (kind in ('scheduled','reminder','unscheduled')),
  template jsonb not null,                    -- the transaction payload, validated by the same schema as POST /transactions
  interval_unit text check (interval_unit in ('day','week','month','year')),
  interval_every smallint check (interval_every > 0),
  day_of_month smallint check (day_of_month between 1 and 31),   -- 31 = last day
  weekday smallint check (weekday between 0 and 6),
  start_date date,
  end_date date,
  max_occurrences integer,
  occurrences integer not null default 0,
  days_in_advance smallint not null default 0,
  next_run_on date,
  auto_send boolean not null default false,
  is_active boolean not null default true,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind = 'unscheduled' or (interval_unit is not null and interval_every is not null and start_date is not null)),
  unique (company_id, name)
);
create index recurring_due on recurring_templates (next_run_on) where is_active and kind <> 'unscheduled';

create table form_styles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  is_default boolean not null default false,
  applies_to text[] not null default '{invoice,estimate,sales_receipt,credit_memo}',
  logo_path text,
  accent_color text,
  font text,
  fields jsonb not null default '{}',
  email_templates jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index form_styles_one_default on form_styles (company_id) where is_default;

create table transactions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  txn_type text not null check (txn_type in (
    'invoice','estimate','sales_receipt','payment','credit_memo','refund_receipt','deposit',
    'bill','bill_payment','expense','check','cc_charge','cc_credit','vendor_credit','purchase_order',
    'journal_entry','transfer','tax_payment','inventory_adjustment','statement')),
  doc_number text,
  txn_date date not null,
  due_date date,
  expires_on date,                                  -- estimates
  contact_id uuid references contacts(id) on delete no action,
  account_id uuid references accounts(id) on delete no action,      -- deposit-to / pay-from / A/R / A/P / transfer-from
  to_account_id uuid references accounts(id) on delete no action,   -- transfer-to
  terms_id uuid references terms(id) on delete set null,
  payment_method_id uuid references payment_methods(id) on delete set null,
  location_id uuid references locations(id) on delete set null,
  tax_agency_id uuid references tax_agencies(id) on delete no action,   -- tax_payment
  currency char(3) not null default 'USD',
  subtotal_cents bigint not null default 0,
  discount_cents bigint not null default 0 check (discount_cents >= 0),
  discount_percent numeric(5,2),
  tax_cents bigint not null default 0,
  total_cents bigint not null default 0,
  balance_cents bigint not null default 0,          -- open amount on invoices, bills, credits; 0 elsewhere
  status text not null default 'open' check (status in (
    'draft','open','sent','partial','paid','pending','accepted','rejected','closed','deposited','voided')),
  is_adjusting boolean not null default false,
  bill_email text[],
  billing_address jsonb,
  shipping_address jsonb,
  customer_memo text,
  private_note text,
  public_token_hash text unique,                    -- customer view link (S22)
  sent_at timestamptz,
  viewed_at timestamptz,
  voided_at timestamptz,
  recurring_template_id uuid references recurring_templates(id) on delete set null,
  form_style_id uuid references form_styles(id) on delete set null,
  details jsonb not null default '{}',              -- type-specific extras (shipping, check printed, statement range...)
  version integer not null default 1,               -- optimistic locking: PATCH sends If-Match
  created_by uuid references app_auth.users(id) on delete set null,
  updated_by uuid references app_auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (balance_cents >= 0 and balance_cents <= greatest(total_cents, 0)),
  check (txn_type <> 'transfer' or (account_id is not null and to_account_id is not null and account_id <> to_account_id)),
  check (txn_type not in ('invoice','estimate','sales_receipt','payment','credit_memo','refund_receipt',
                          'bill','bill_payment','vendor_credit','purchase_order','statement') or contact_id is not null)
);
create index on transactions (company_id, txn_type, txn_date desc);
create index on transactions (company_id, txn_date desc);
create index on transactions (contact_id, txn_date desc);
create index on transactions (account_id);
create index on transactions (to_account_id);
create index on transactions (terms_id);
create index on transactions (payment_method_id);
create index on transactions (location_id);
create index on transactions (tax_agency_id);
create index on transactions (recurring_template_id);
create index on transactions (form_style_id);
create index on transactions (created_by);
create index on transactions (updated_by);
create index transactions_open on transactions (company_id, txn_type, due_date) where balance_cents > 0 and voided_at is null;
create index transactions_doc_trgm on transactions using gin (doc_number gin_trgm_ops);
-- sales document numbers are unique per type (bills and checks use the vendor's number, which may repeat)
create unique index transactions_doc_number_unique on transactions (company_id, txn_type, doc_number)
  where doc_number is not null and txn_type in ('invoice','estimate','sales_receipt','credit_memo','refund_receipt','purchase_order');

create table transaction_lines (       -- the document lines the user typed (S21 line table)
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  transaction_id uuid not null references transactions(id) on delete cascade,
  line_no integer not null,
  line_kind text not null check (line_kind in ('item','category','journal','subtotal','description','deposit')),
  item_id uuid references items(id) on delete no action,
  account_id uuid references accounts(id) on delete no action,
  description text,
  service_date date,
  qty numeric(18,4),
  rate_cents numeric(18,4),
  amount_cents bigint not null default 0,
  side text check (side in ('debit','credit')),          -- journal lines only
  taxable boolean not null default false,
  tax_code_id uuid references tax_codes(id) on delete no action,
  class_id uuid references classes(id) on delete set null,
  contact_id uuid references contacts(id) on delete no action,  -- billable customer, or JE name
  billable boolean not null default false,
  billed_transaction_id uuid references transactions(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (transaction_id, line_no),
  check (line_kind <> 'journal' or (side is not null and account_id is not null and amount_cents >= 0)),
  check (line_kind <> 'item' or item_id is not null),
  check (line_kind <> 'category' or account_id is not null)
);
create index on transaction_lines (item_id);
create index on transaction_lines (account_id);
create index on transaction_lines (tax_code_id);
create index on transaction_lines (class_id);
create index on transaction_lines (contact_id);
create index on transaction_lines (billed_transaction_id);
create index transaction_lines_unbilled on transaction_lines (company_id, contact_id) where billable and billed_transaction_id is null;

create table ledger_entries (          -- what the transaction posted; reports read only this
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  transaction_id uuid not null references transactions(id) on delete cascade,
  transaction_line_id uuid references transaction_lines(id) on delete set null,
  account_id uuid not null references accounts(id) on delete no action,
  txn_date date not null,
  debit_cents bigint not null default 0 check (debit_cents >= 0),
  credit_cents bigint not null default 0 check (credit_cents >= 0),
  contact_id uuid references contacts(id) on delete no action,
  item_id uuid references items(id) on delete no action,
  class_id uuid references classes(id) on delete set null,
  location_id uuid references locations(id) on delete set null,
  tax_rate_id uuid references tax_rates(id) on delete no action,   -- tax lines, for the tax liability report
  memo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((debit_cents = 0) <> (credit_cents = 0))      -- exactly one side, never zero lines
);
create index on ledger_entries (company_id, account_id, txn_date);
create index on ledger_entries (company_id, txn_date);
create index on ledger_entries (transaction_id);
create index on ledger_entries (transaction_line_id);
create index on ledger_entries (account_id);
create index on ledger_entries (contact_id, txn_date);
create index on ledger_entries (item_id);
create index on ledger_entries (class_id);
create index on ledger_entries (location_id);
create index on ledger_entries (tax_rate_id);

-- payment applications, deposits, conversions: every "this document settles / came from that one"
create table transaction_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  from_transaction_id uuid not null references transactions(id) on delete cascade,   -- payment, deposit, invoice (from estimate)...
  to_transaction_id uuid not null references transactions(id) on delete cascade,     -- invoice, payment, estimate...
  link_type text not null check (link_type in (
    'payment_application','credit_application','deposit_item','estimate_to_invoice',
    'po_to_bill','billable_to_invoice','refund_of','tax_return_payment')),
  amount_cents bigint not null default 0 check (amount_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (from_transaction_id, to_transaction_id, link_type),
  check (from_transaction_id <> to_transaction_id)
);
create index on transaction_links (to_transaction_id);
create index on transaction_links (company_id, link_type);

create table number_sequences (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  txn_type text not null,
  prefix text not null default '',
  next_value bigint not null default 1001,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, txn_type)
);

-- row-locked counter: two invoices saved at once can't get the same number
create or replace function next_doc_number(p_company uuid, p_type text) returns text
language sql as $$
  insert into number_sequences (company_id, txn_type, next_value) values (p_company, p_type, 1002)
  on conflict (company_id, txn_type) do update set next_value = number_sequences.next_value + 1
  returning prefix || (next_value - 1)::text;
$$;

-- ---------------------------------------------------------------------------
-- banking
-- ---------------------------------------------------------------------------

create table bank_connections (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  provider text not null check (provider in ('plaid')),
  institution_name text not null,
  external_item_id text not null,
  access_token_secret_id uuid not null,   -- Supabase Vault secret id; the token itself never sits in a table
  status text not null default 'ok' check (status in ('ok','needs_reauth','error','disconnected')),
  error_code text,
  sync_cursor text,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, external_item_id)
);
create index on bank_connections (company_id);

create table bank_accounts (            -- a feed (aggregator or file import) mapped to one COA account
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  connection_id uuid references bank_connections(id) on delete set null,   -- null = file import only
  account_id uuid not null unique references accounts(id) on delete no action,
  external_account_id text,
  name text not null,
  mask text,
  bank_balance_cents bigint,
  bank_balance_at timestamptz,
  history_start_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (connection_id, external_account_id)
);
create index on bank_accounts (company_id);

create table import_jobs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  kind text not null check (kind in ('bank_file','customers','vendors','items','accounts','invoices')),
  bank_account_id uuid references bank_accounts(id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  mapping jsonb not null default '{}',
  status text not null default 'uploaded' check (status in ('uploaded','mapped','previewed','importing','done','failed')),
  row_count integer,
  imported_count integer,
  error_rows jsonb not null default '[]',
  created_by uuid references app_auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on import_jobs (company_id, created_at desc);
create index on import_jobs (bank_account_id);
create index on import_jobs (created_by);

create table bank_rules (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  priority integer not null,
  direction text not null check (direction in ('in','out')),
  bank_account_ids uuid[],               -- null = all bank accounts
  match_mode text not null default 'all' check (match_mode in ('all','any')),
  conditions jsonb not null,             -- [{field: description|bank_text|amount, op, value}], zod-validated
  actions jsonb not null,                -- {txn_type, splits:[{account_id, percent|amount}], payee_id, class_id, memo}
  auto_confirm boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, name)
);
create index on bank_rules (company_id, priority);

create table bank_feed_txns (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  bank_account_id uuid not null references bank_accounts(id) on delete cascade,
  external_id text not null,             -- aggregator id, or a hash for file imports (see architecture.md)
  posted_date date not null,
  amount_cents bigint not null check (amount_cents <> 0),   -- + money in, - money out
  description text not null,
  bank_memo text,
  payee_guess text,
  status text not null default 'for_review' check (status in ('for_review','categorized','excluded','removed')),
  suggestion jsonb,                      -- {kind: categorize|match|transfer, account_id, contact_id, transaction_ids[], confidence}
  rule_id uuid references bank_rules(id) on delete set null,
  resolved_transaction_id uuid references transactions(id) on delete set null,
  resolved_by uuid references app_auth.users(id) on delete set null,
  resolved_at timestamptz,
  import_job_id uuid references import_jobs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bank_account_id, external_id)
);
create index on bank_feed_txns (company_id, status, posted_date desc);
create index on bank_feed_txns (bank_account_id, status, posted_date desc);
create index on bank_feed_txns (rule_id);
create index on bank_feed_txns (resolved_transaction_id);
create index on bank_feed_txns (resolved_by);
create index on bank_feed_txns (import_job_id);
create index bank_feed_desc_trgm on bank_feed_txns using gin (description gin_trgm_ops);

create table bank_feed_matches (        -- one bank line matched to several existing transactions (e.g. a deposit of 3 payments)
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  bank_feed_txn_id uuid not null references bank_feed_txns(id) on delete cascade,
  transaction_id uuid not null references transactions(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bank_feed_txn_id, transaction_id)
);
create index on bank_feed_matches (transaction_id);

create table reconciliations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete no action,
  statement_end_date date not null,
  beginning_balance_cents bigint not null,
  ending_balance_cents bigint not null,
  status text not null default 'in_progress' check (status in ('in_progress','completed','undone')),
  adjustment_transaction_id uuid references transactions(id) on delete set null,
  completed_by uuid references app_auth.users(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index reconciliations_one_open on reconciliations (account_id) where status = 'in_progress';
create index on reconciliations (company_id, account_id, statement_end_date desc);
create index on reconciliations (adjustment_transaction_id);
create index on reconciliations (completed_by);

-- cleared / reconciled state per (transaction, bank account). Lives outside ledger_entries so
-- re-posting an edited transaction doesn't lose it.
create table cleared_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  transaction_id uuid not null references transactions(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete no action,
  status text not null check (status in ('cleared','reconciled')),
  reconciliation_id uuid references reconciliations(id) on delete set null,
  cleared_amount_cents bigint not null,  -- signed net effect on the account when it was ticked
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (transaction_id, account_id),
  check (status <> 'reconciled' or reconciliation_id is not null)
);
create index on cleared_items (company_id, account_id, status);
create index on cleared_items (account_id);
create index on cleared_items (reconciliation_id);

-- ---------------------------------------------------------------------------
-- tax returns, files, email, payments, saved reports, audit
-- ---------------------------------------------------------------------------

create table tax_returns (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  agency_id uuid not null references tax_agencies(id) on delete no action,
  period_start date not null,
  period_end date not null,
  due_date date not null,
  tax_due_cents bigint not null default 0,
  adjustment_cents bigint not null default 0,
  status text not null default 'open' check (status in ('open','filed','partially_paid','paid')),
  filed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agency_id, period_start),
  check (period_end >= period_start)
);
create index on tax_returns (company_id, status, due_date);

create table attachments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 25 * 1024 * 1024),
  source text not null default 'upload' check (source in ('upload','email','mobile')),
  receipt_status text not null default 'none' check (receipt_status in ('none','processing','needs_review','matched','failed')),
  extracted jsonb,                       -- {vendor, date, total_cents, tax_cents, currency, confidence}
  uploaded_by uuid references app_auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on attachments (company_id, receipt_status, created_at desc);
create index on attachments (uploaded_by);

create table attachment_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  attachment_id uuid not null references attachments(id) on delete cascade,
  transaction_id uuid references transactions(id) on delete cascade,
  contact_id uuid references contacts(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(transaction_id, contact_id) = 1),
  unique nulls not distinct (attachment_id, transaction_id, contact_id)
);
create index on attachment_links (transaction_id);
create index on attachment_links (contact_id);

create table email_messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  transaction_id uuid references transactions(id) on delete set null,
  kind text not null check (kind in ('invoice','estimate','sales_receipt','statement','reminder','payment_receipt','invite')),
  to_emails text[] not null,
  cc_emails text[] not null default '{}',
  subject text not null,
  idempotency_key text not null unique,  -- e.g. reminder:<invoice>:<due-date-offset>
  provider_message_id text unique,
  status text not null default 'queued' check (status in ('queued','sent','delivered','opened','bounced','complained','failed')),
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on email_messages (company_id, created_at desc);
create index on email_messages (transaction_id);

create table online_payments (           -- invoices paid on the customer view through Stripe (F05)
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  invoice_id uuid not null references transactions(id) on delete no action,
  stripe_payment_intent_id text not null unique,
  amount_cents bigint not null check (amount_cents > 0),
  fee_cents bigint,
  status text not null check (status in ('requires_payment','processing','succeeded','failed','refunded')),
  payment_transaction_id uuid references transactions(id) on delete set null,
  stripe_payout_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on online_payments (invoice_id);
create index on online_payments (payment_transaction_id);
create index on online_payments (company_id, stripe_payout_id);

create table webhook_events (            -- idempotency for every inbound webhook; service role only
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('stripe','plaid','email')),
  external_event_id text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, external_event_id)
);
create index webhook_events_unprocessed on webhook_events (received_at) where processed_at is null;

create table saved_reports (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  report_key text not null,
  params jsonb not null,
  created_by uuid references app_auth.users(id) on delete set null,
  is_shared boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, name)
);
create index on saved_reports (created_by);

create table audit_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  user_id uuid references app_auth.users(id) on delete set null,
  entity_type text not null,
  entity_id uuid not null,
  action text not null check (action in ('insert','update','delete','login','export','closing_password_used')),
  closing_override boolean not null default false,
  diff jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on audit_events (company_id, created_at desc);
create index on audit_events (entity_type, entity_id, created_at desc);
create index on audit_events (user_id);

-- ---------------------------------------------------------------------------
-- could-haves (phase 3): time, budgets, mileage
-- ---------------------------------------------------------------------------

create table time_activities (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  worker_id uuid not null references contacts(id) on delete no action,       -- employee or vendor
  customer_id uuid references contacts(id) on delete no action,
  item_id uuid references items(id) on delete no action,
  activity_date date not null,
  minutes integer not null check (minutes > 0 and minutes <= 24 * 60),
  billable boolean not null default false,
  rate_cents numeric(18,4),
  description text,
  billed_transaction_id uuid references transactions(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on time_activities (company_id, activity_date desc);
create index on time_activities (worker_id);
create index on time_activities (customer_id);
create index on time_activities (item_id);
create index on time_activities (billed_transaction_id);

create table budgets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  fiscal_year smallint not null,
  subdivide_by text not null default 'none' check (subdivide_by in ('none','class','location','customer')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, name)
);

create table budget_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  budget_id uuid not null references budgets(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete no action,
  dimension_id uuid,                     -- class/location/customer id per budgets.subdivide_by
  month date not null check (extract(day from month) = 1),
  amount_cents bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (budget_id, account_id, dimension_id, month)
);
create index on budget_lines (account_id);

create table trips (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  user_id uuid not null references app_auth.users(id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  start_place text,
  end_place text,
  distance_miles numeric(9,2) not null check (distance_miles >= 0),
  purpose text not null default 'unreviewed' check (purpose in ('unreviewed','business','personal')),
  vehicle text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ended_at > started_at)
);
create index on trips (company_id, user_id, started_at desc);
create index on trips (user_id);

-- ---------------------------------------------------------------------------
-- invariants
-- ---------------------------------------------------------------------------

-- 1. every transaction balances. Deferred, so the app can delete + re-insert entries in one DB transaction.
create or replace function check_txn_balanced() returns trigger language plpgsql as $$
declare
  tid uuid := coalesce(new.transaction_id, old.transaction_id);
  diff bigint;
begin
  select coalesce(sum(debit_cents - credit_cents), 0) into diff from ledger_entries where transaction_id = tid;
  if diff <> 0 then
    raise exception 'transaction % is out of balance by % cents', tid, diff using errcode = '23514';
  end if;
  return null;
end $$;

create constraint trigger ledger_balanced
  after insert or update or delete on ledger_entries
  deferrable initially deferred
  for each row execute function check_txn_balanced();

-- 2. closed periods. The server sets `app.closing_override = 'on'` (set local) only after it has
--    checked the closing password; the audit trigger records that it did.
create or replace function enforce_closing_date() returns trigger language plpgsql as $$
declare
  cd date;
  cid uuid := coalesce(new.company_id, old.company_id);
begin
  if coalesce(current_setting('app.closing_override', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  select closing_date into cd from companies where id = cid;
  if cd is null then return coalesce(new, old); end if;
  if (tg_op in ('UPDATE','DELETE') and old.txn_date <= cd)
     or (tg_op in ('INSERT','UPDATE') and new.txn_date <= cd) then
    raise exception 'the books are closed through %', cd using errcode = 'P0001', hint = 'closing_date';
  end if;
  return coalesce(new, old);
end $$;

create trigger ledger_closing_date
  before insert or update or delete on ledger_entries
  for each row execute function enforce_closing_date();

-- 3. reconciled transactions. Changing amount, date, accounts, or voiding/deleting needs
--    `app.allow_reconciled_edit = 'on'`, set only after the user confirms the warning (F10 edge).
create or replace function protect_reconciled() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.allow_reconciled_edit', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE'
     and (new.txn_date, new.total_cents, new.account_id, new.to_account_id, new.voided_at)
         is not distinct from (old.txn_date, old.total_cents, old.account_id, old.to_account_id, old.voided_at) then
    return new;
  end if;
  if exists (select 1 from cleared_items where transaction_id = old.id and status = 'reconciled') then
    raise exception 'transaction % is reconciled', old.id using errcode = 'P0001', hint = 'reconciled';
  end if;
  return coalesce(new, old);
end $$;

create trigger transactions_protect_reconciled
  before update or delete on transactions
  for each row execute function protect_reconciled();

-- 4. audit trail
create or replace function audit_row() returns trigger language plpgsql security definer set search_path = public as $$
declare
  row_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  row_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  cid uuid := coalesce((coalesce(row_new, row_old) ->> 'company_id')::uuid, (coalesce(row_new, row_old) ->> 'id')::uuid);
begin
  -- erasing a whole company (account deletion): its audit trail goes with it, so don't write to it
  if coalesce(current_setting('app.erasing_company', true), '') = cid::text then return null; end if;
  insert into audit_events (company_id, user_id, entity_type, entity_id, action, closing_override, diff)
  values (cid, app_auth.uid(), tg_table_name, (coalesce(row_new, row_old) ->> 'id')::uuid, lower(tg_op),
          coalesce(current_setting('app.closing_override', true), '') = 'on',
          jsonb_build_object('old', row_old, 'new', row_new));
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['companies','company_members','accounts','contacts','items','transactions',
                           'bank_rules','reconciliations','tax_agencies','tax_rates','tax_returns',
                           'recurring_templates','invitations'] loop
    execute format('create trigger %I after insert or update or delete on %I for each row execute function audit_row()',
                   t || '_audit', t);
  end loop;
end $$;

-- updated_at on every table that has it
do $$
declare t text;
begin
  for t in select table_name from information_schema.columns
           where table_schema = 'public' and column_name = 'updated_at' loop
    execute format('create trigger %I before update on %I for each row execute function set_updated_at()',
                   t || '_updated_at', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- row level security
-- ---------------------------------------------------------------------------
-- read: any active member of the company.
-- write: admin, standard, accountant. reports_only reads only. time_only writes time_activities only.
-- Admin-only tables (members, invitations, company settings) are handled separately below.

do $$
declare t text;
begin
  foreach t in array array[
    'accounts','terms','payment_methods','classes','locations','tax_agencies','tax_rates','tax_codes',
    'tax_code_rates','contacts','items','bundle_components','recurring_templates','form_styles',
    'transactions','transaction_lines','ledger_entries','transaction_links','number_sequences',
    'bank_connections','bank_accounts','import_jobs','bank_rules','bank_feed_txns','bank_feed_matches',
    'reconciliations','cleared_items','tax_returns','attachments','attachment_links','email_messages',
    'online_payments','saved_reports','budgets','budget_lines','trips'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
  end loop;
end $$;

alter table time_activities enable row level security;
create policy time_activities_read on time_activities for select using (has_company_role(company_id));
create policy time_activities_write on time_activities for all
  using (has_company_role(company_id, array['admin','standard','accountant','time_only']))
  with check (has_company_role(company_id, array['admin','standard','accountant','time_only']));

alter table companies enable row level security;
create policy companies_read on companies for select using (has_company_role(id));
create policy companies_write on companies for update
  using (has_company_role(id, array['admin'])) with check (has_company_role(id, array['admin']));
-- insert goes through create_company(); delete is not exposed.

alter table company_members enable row level security;
create policy members_read on company_members for select using (has_company_role(company_id));
create policy members_write on company_members for all
  using (has_company_role(company_id, array['admin'])) with check (has_company_role(company_id, array['admin']));

alter table invitations enable row level security;
create policy invitations_admin on invitations for all
  using (has_company_role(company_id, array['admin'])) with check (has_company_role(company_id, array['admin']));

alter table audit_events enable row level security;
create policy audit_read on audit_events for select using (has_company_role(company_id, array['admin','accountant']));
-- no write policy: only the security-definer audit trigger inserts.

alter table webhook_events enable row level security;   -- no policies: service role only

alter table company_secrets enable row level security;   -- no policies: service role only

-- ---------------------------------------------------------------------------
-- read views (security_invoker so RLS still applies)
-- ---------------------------------------------------------------------------

create view open_documents with (security_invoker = true) as
select t.*,
       (t.due_date < (now() at time zone c.timezone)::date) as is_overdue
from transactions t
join companies c on c.id = t.company_id
where t.balance_cents > 0 and t.voided_at is null
  and t.txn_type in ('invoice','bill','credit_memo','vendor_credit','payment');

create view account_balances with (security_invoker = true) as
select a.id as account_id, a.company_id, a.account_type,
       coalesce(sum(l.debit_cents - l.credit_cents), 0) as net_debit_cents
from accounts a
left join ledger_entries l on l.account_id = a.id
group by a.id;
