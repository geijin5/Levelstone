-- Catering quotes the customer accepts from a link, and a calendar of local events next to sales.

alter table catering_orders add column quote_token text unique check (quote_token is null or quote_token ~ '^[A-Za-z0-9_-]{20,64}$');
alter table catering_orders add column quote_sent_at timestamptz;
alter table catering_orders add column quote_answer text check (quote_answer in ('accepted','declined'));
alter table catering_orders add column quote_answered_at timestamptz;
alter table catering_orders add column quote_name text check (quote_name is null or length(quote_name) <= 120);
alter table catering_orders add column quote_note text check (quote_note is null or length(quote_note) <= 1000);
alter table catering_orders add column quote_total_cents bigint;          -- the total they accepted, to see changes since

alter table email_messages drop constraint if exists email_messages_kind_check;
alter table email_messages add constraint email_messages_kind_check
  check (kind in ('invoice','estimate','sales_receipt','statement','reminder','payment_receipt','invite','year_end_review','year_end_pack','estimated_tax','purchase_order','low_stock','portal','weekly_summary','stock_alert','rewards_card','rewards_birthday','catering_reminder','rewards_missyou','catering_quote'));

create table local_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  start_date date not null,
  end_date date not null,
  location_id uuid references locations(id) on delete set null,      -- the shop it's near; null for both
  kind text not null default 'event' check (kind in ('event','school','holiday','sports','fair','other')),
  notes text check (notes is null or length(notes) <= 1000),
  yearly boolean not null default false,
  created_at timestamptz not null default now(),
  check (end_date >= start_date and end_date - start_date <= 60)
);
create index on local_events (company_id, start_date);

alter table local_events enable row level security;
create policy local_events_read on local_events for select using (has_company_role(company_id));
create policy local_events_staff_read on local_events for select using (is_staff(company_id));
create policy local_events_write on local_events for all using (has_company_role(company_id, array['admin','standard','accountant'])) with check (has_company_role(company_id, array['admin','standard','accountant']));
grant select, insert, update, delete on local_events to authenticated;
