-- Customer portal: one private link per customer showing all their invoices. The token's hash
-- finds the portal; the token itself is kept encrypted so the business can copy the link again.
create table customer_portals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  token_hash text not null unique,
  token_encrypted text,
  last_opened_at timestamptz,
  created_at timestamptz not null default now(),
  unique (contact_id)
);
create index on customer_portals (company_id);

-- one-off invoice links the portal makes when a customer opens an invoice from it, so the
-- invoice's emailed link keeps working
create table invoice_link_tokens (
  token_hash text primary key,
  company_id uuid not null references companies(id) on delete cascade,
  transaction_id uuid not null references transactions(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index on invoice_link_tokens (transaction_id);

-- Email in: each company gets a private address; bills and receipts sent there land in an inbox
create table inbound_addresses (
  company_id uuid primary key references companies(id) on delete cascade,
  local_part text not null unique check (local_part ~ '^[a-z0-9]{6,40}$'),
  created_at timestamptz not null default now()
);

create table inbox_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  message_id text,
  from_email text,
  from_name text,
  subject text,
  body_text text check (length(body_text) <= 20000),
  attachment_ids uuid[] not null default '{}',
  amount_guess_cents bigint,
  date_guess date,
  vendor_guess_id uuid references contacts(id) on delete set null,
  status text not null default 'new' check (status in ('new','done','dismissed')),
  transaction_id uuid references transactions(id) on delete set null,
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, message_id)
);
create index on inbox_items (company_id, status, received_at desc);
create trigger inbox_items_updated_at before update on inbox_items for each row execute function set_updated_at();

do $$
declare t text;
begin
  foreach t in array array['customer_portals','invoice_link_tokens','inbound_addresses','inbox_items'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;

alter table email_messages drop constraint if exists email_messages_kind_check;
alter table email_messages add constraint email_messages_kind_check
  check (kind in ('invoice','estimate','sales_receipt','statement','reminder','payment_receipt','invite','year_end_review','year_end_pack','estimated_tax','purchase_order','low_stock','portal'));
