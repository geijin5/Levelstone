-- A catering request form for the business's own website: a page at /book/<token> that the website
-- shows in a frame (or links to). Requests wait in Catering until someone books or declines them.

create table catering_forms (
  company_id uuid primary key references companies(id) on delete cascade,
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{16,64}$'),
  enabled boolean not null default true,
  note text check (note is null or length(note) <= 500),          -- shown above the form, e.g. "Two weeks' notice, please"
  created_at timestamptz not null default now()
);

create table catering_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  email text check (email is null or length(email) <= 254),
  phone text check (phone is null or length(phone) <= 40),
  event_date date not null,
  start_time time,
  place text check (place is null or length(place) <= 300),
  guests int check (guests is null or guests between 1 and 100000),
  details text check (details is null or length(details) <= 2000),
  location_id uuid references locations(id) on delete set null,   -- the shop they asked for, if there's a choice
  status text not null default 'new' check (status in ('new','booked','declined')),
  order_id uuid references catering_orders(id) on delete set null,
  created_at timestamptz not null default now(),
  check (email is not null or phone is not null)
);
create index on catering_requests (company_id, status, created_at desc);

alter table catering_orders add column request_id uuid references catering_requests(id) on delete set null;

alter table alert_prefs add column requests boolean not null default true;

do $$
declare t text;
begin
  foreach t in array array['catering_forms','catering_requests'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;
-- shop staff book requests too
create policy catering_requests_staff on catering_requests for all using (is_staff(company_id)) with check (is_staff(company_id));
