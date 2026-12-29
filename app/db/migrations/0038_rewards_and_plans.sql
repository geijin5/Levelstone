-- A rewards club (a punch card on the customer's phone, and a birthday treat by email), a flavor of
-- the week on the website menu, booked dates on the catering form, and the numbers behind the
-- break-even tracker and the off-season planner.

create table rewards_programs (
  company_id uuid primary key references companies(id) on delete cascade,
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{16,64}$'),   -- the sign-up page, /r/<token>
  enabled boolean not null default true,
  punches_needed int not null default 9 check (punches_needed between 2 and 50),
  reward text not null default 'a free single scoop' check (length(reward) between 1 and 80),
  birthday_enabled boolean not null default true,
  birthday_reward text not null default 'a free kids cone' check (length(birthday_reward) between 1 and 80),
  created_at timestamptz not null default now()
);

create table rewards_members (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  card_code text not null unique check (card_code ~ '^[A-Za-z0-9_-]{16,64}$'), -- the card, /card/<code>, and its QR code
  name text not null check (length(name) between 1 and 80),
  email text not null check (length(email) between 3 and 254),
  birth_month smallint check (birth_month between 1 and 12),
  birth_day smallint check (birth_day between 1 and 31),
  punches int not null default 0 check (punches >= 0),
  free_waiting int not null default 0 check (free_waiting >= 0),
  birthday_sent_year int,
  birthday_used_year int,
  emails_ok boolean not null default true,
  location_id uuid references locations(id) on delete set null,          -- where they signed up
  created_at timestamptz not null default now(),
  last_visit_at timestamptz,
  check ((birth_month is null) = (birth_day is null))
);
create unique index on rewards_members (company_id, lower(email));
create index on rewards_members (company_id, birth_month, birth_day);

create table rewards_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  member_id uuid not null references rewards_members(id) on delete cascade,
  kind text not null check (kind in ('joined','punch','free_used','birthday_used')),
  qty int not null default 1,
  location_id uuid references locations(id) on delete set null,
  created_by uuid references app_auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  -- the card as it was, so the last change can be undone exactly
  before_punches int not null default 0,
  before_free int not null default 0,
  before_birthday_year int
);
create index on rewards_events (member_id, created_at desc);
create index on rewards_events (company_id, created_at);

alter table email_messages drop constraint if exists email_messages_kind_check;
alter table email_messages add constraint email_messages_kind_check
  check (kind in ('invoice','estimate','sales_receipt','statement','reminder','payment_receipt','invite','year_end_review','year_end_pack','estimated_tax','purchase_order','low_stock','portal','weekly_summary','stock_alert','rewards_card','rewards_birthday'));

-- flavor of the week, shown by the website menu
alter table stock_menus add column feature_name text check (feature_name is null or length(feature_name) between 1 and 60);
alter table stock_menus add column feature_note text check (feature_note is null or length(feature_note) <= 200);
alter table stock_menus add column feature_until date;
-- a flavor of the week can be chosen before the menu is ever turned on: no link until then
alter table stock_menus alter column token drop not null;

-- booked dates on the catering form: a date with this many events is shown as booked
alter table catering_forms add column per_day int not null default 1 check (per_day between 1 and 20);
alter table catering_forms add column show_booked boolean not null default true;

-- what each shop costs to keep open whether it sells or not
create table fixed_costs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  location_id uuid references locations(id) on delete cascade,             -- null: shared, split between the shops
  name text not null check (length(name) between 1 and 60),
  monthly_cents bigint not null check (monthly_cents >= 0),
  months smallint[] not null default '{1,2,3,4,5,6,7,8,9,10,11,12}' check (months <@ '{1,2,3,4,5,6,7,8,9,10,11,12}' and cardinality(months) > 0),
  created_at timestamptz not null default now()
);
create index on fixed_costs (company_id);

-- when each shop is open; and the costs that rise with sales (stock, cups, card fees) as a share of them
create table shop_seasons (
  location_id uuid primary key references locations(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  open_months smallint[] not null default '{1,2,3,4,5,6,7,8,9,10,11,12}' check (open_months <@ '{1,2,3,4,5,6,7,8,9,10,11,12}'),
  days_a_week smallint not null default 7 check (days_a_week between 1 and 7)
);
create table money_plans (
  company_id uuid primary key references companies(id) on delete cascade,
  variable_pct numeric(5,2) check (variable_pct is null or variable_pct between 0 and 95),
  set_aside_cents bigint not null default 0 check (set_aside_cents >= 0)
);

do $$
declare t text;
begin
  foreach t in array array['rewards_programs','rewards_members','rewards_events','fixed_costs','shop_seasons','money_plans'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;
-- staff punch cards and give treats at the counter
create policy rewards_programs_staff_read on rewards_programs for select using (is_staff(company_id));
create policy rewards_members_staff_read on rewards_members for select using (is_staff(company_id));
create policy rewards_members_staff_update on rewards_members for update using (is_staff(company_id)) with check (is_staff(company_id));
create policy rewards_events_staff_read on rewards_events for select using (is_staff(company_id));
create policy rewards_events_staff_insert on rewards_events for insert with check (is_staff(company_id) and created_by = app_auth.uid());
create policy rewards_events_staff_delete on rewards_events for delete using (is_staff(company_id) and created_by = app_auth.uid());
