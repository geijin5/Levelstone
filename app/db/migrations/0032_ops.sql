-- Running the shops: stock alerts by email and phone notification, opening and closing
-- checklists, and the weather next to sales.

-- ── alerts ────────────────────────────────────────────────────────────────────────────────────
-- what each person wants to hear about, and how
create table alert_prefs (
  company_id uuid not null references companies(id) on delete cascade,
  user_id uuid not null references app_auth.users(id) on delete cascade,
  by_email boolean not null default false,
  by_push boolean not null default false,
  sold_out boolean not null default true,
  running_low boolean not null default false,
  readings boolean not null default true,                           -- checklist readings out of range
  updated_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

-- a phone or browser that agreed to notifications (Web Push); belongs to its person
create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references app_auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) <= 200),
  auth text not null check (length(auth) <= 100),
  label text check (label is null or length(label) <= 100),
  created_at timestamptz not null default now(),
  last_sent_at timestamptz
);
create index on push_subscriptions (user_id);

-- each item's state at each shop when last looked at, so an alert goes once, as it changes
create table stock_alert_state (
  company_id uuid not null references companies(id) on delete cascade,
  stock_item_id uuid not null references stock_items(id) on delete cascade,
  location_key text not null,                                       -- a location id, or 'none'
  state text not null check (state in ('ok','low','out')),
  changed_at timestamptz not null default now(),
  primary key (stock_item_id, location_key)
);
create index on stock_alert_state (company_id);

-- server-wide secrets the app makes for itself (the Web Push key pair). No grant: server only.
create table app_secrets (name text primary key, value text not null, created_at timestamptz not null default now());
revoke all on app_secrets from public;

alter table email_messages drop constraint if exists email_messages_kind_check;
alter table email_messages add constraint email_messages_kind_check
  check (kind in ('invoice','estimate','sales_receipt','statement','reminder','payment_receipt','invite','year_end_review','year_end_pack','estimated_tax','purchase_order','low_stock','portal','weekly_summary','stock_alert'));

-- ── checklists ────────────────────────────────────────────────────────────────────────────────
create table checklists (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  position int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index on checklists (company_id);

create table checklist_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  checklist_id uuid not null references checklists(id) on delete cascade,
  text text not null check (length(text) between 1 and 120),
  kind text not null default 'tick' check (kind in ('tick','number')),
  unit text check (unit is null or length(unit) <= 10),             -- °F
  min_value numeric(10,2),                                           -- a reading outside this is flagged
  max_value numeric(10,2),
  position int not null default 0,
  is_active boolean not null default true
);
create index on checklist_items (checklist_id);

-- one list done at one shop on one day
create table checklist_runs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  checklist_id uuid not null references checklists(id) on delete cascade,
  location_id uuid references locations(id) on delete set null,
  run_date date not null,
  started_by uuid references app_auth.users(id) on delete set null,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  completed_by uuid references app_auth.users(id) on delete set null
);
create unique index on checklist_runs (checklist_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), run_date);
create index on checklist_runs (company_id, run_date desc);

create table checklist_checks (
  run_id uuid not null references checklist_runs(id) on delete cascade,
  item_id uuid not null references checklist_items(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  value numeric(10,2),
  out_of_range boolean not null default false,
  note text check (note is null or length(note) <= 300),
  done_by uuid references app_auth.users(id) on delete set null,
  done_at timestamptz not null default now(),
  primary key (run_id, item_id)
);

-- ── weather ───────────────────────────────────────────────────────────────────────────────────
-- where a shop is, for its weather: the point, and the stations near it
create table weather_places (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  location_id uuid references locations(id) on delete cascade,      -- null: the business as a whole
  label text not null check (length(label) <= 200),
  lat numeric(8,5) not null check (lat between -90 and 90),
  lon numeric(8,5) not null check (lon between -180 and 180),
  nws_station text check (nws_station ~ '^[A-Z0-9]{3,5}$'),          -- for the last few days and the forecast
  ghcn_station text check (ghcn_station ~ '^[A-Z0-9]{11}$'),        -- NOAA daily history
  forecast_url text,
  synced_at timestamptz,
  error text
);
create unique index on weather_places (company_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table weather_days (
  place_id uuid not null references weather_places(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  day date not null,
  high_f numeric(5,1),
  low_f numeric(5,1),
  precip_in numeric(6,2),
  summary text check (summary is null or length(summary) <= 80),
  rain_chance int check (rain_chance between 0 and 100),             -- forecasts only
  source text not null check (source in ('history','observed','forecast')),
  primary key (place_id, day)
);
create index on weather_days (company_id, day);

do $$
declare t text;
begin
  foreach t in array array['alert_prefs','stock_alert_state','checklists','checklist_items','checklist_runs','checklist_checks','weather_places','weather_days'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;

-- your own alert settings, whatever your role
create policy alert_prefs_own on alert_prefs for all
  using (user_id = app_auth.uid() and has_company_role(company_id))
  with check (user_id = app_auth.uid() and has_company_role(company_id));

alter table push_subscriptions enable row level security;
create policy push_subscriptions_own on push_subscriptions for all using (user_id = app_auth.uid()) with check (user_id = app_auth.uid());
grant select, insert, update, delete on push_subscriptions to authenticated;
