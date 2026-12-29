-- What a recipe costs to make, catering reminders the day before, and an alert when a shop falls
-- behind its break-even. Costs and prices are money: staff can't read them.

create table recipe_cost_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  recipe_id uuid not null references recipes(id) on delete cascade,
  -- a stock item brings its own unit and cost; otherwise the line has them
  stock_item_id uuid references stock_items(id) on delete set null,
  name text not null check (length(name) between 1 and 100),
  qty numeric(14,6) not null check (qty > 0 and qty < 100000),  -- may be a fraction: 1/40 of a tub
  unit text check (unit is null or length(unit) <= 30),
  unit_cost_cents numeric(14,3) check (unit_cost_cents is null or unit_cost_cents >= 0),
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index on recipe_cost_lines (recipe_id, position);

create table recipe_prices (
  recipe_id uuid primary key references recipes(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  price_cents bigint check (price_cents is null or price_cents between 0 and 100000000),
  updated_at timestamptz not null default now()
);

-- the day before an event: the team hears what to bring, and the customer (if they want) a reminder
alter table catering_orders add column remind_customer boolean not null default true;
alter table catering_orders add column team_reminded_on date;
alter table catering_orders add column customer_reminded_on date;

alter table alert_prefs add column catering boolean not null default true;
alter table alert_prefs add column break_even boolean not null default true;

-- tell the owner when a shop is this far behind its break-even for the month (null: off)
alter table money_plans add column alert_behind_cents bigint check (alert_behind_cents is null or alert_behind_cents > 0);
create table break_even_alerts (
  company_id uuid not null references companies(id) on delete cascade,
  shop text not null,                -- a location id, or 'all'
  last_sent_on date not null,
  primary key (company_id, shop)
);

alter table email_messages drop constraint if exists email_messages_kind_check;
alter table email_messages add constraint email_messages_kind_check
  check (kind in ('invoice','estimate','sales_receipt','statement','reminder','payment_receipt','invite','year_end_review','year_end_pack','estimated_tax','purchase_order','low_stock','portal','weekly_summary','stock_alert','rewards_card','rewards_birthday','catering_reminder'));

do $$
declare t text;
begin
  foreach t in array array['recipe_cost_lines','recipe_prices','break_even_alerts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;
