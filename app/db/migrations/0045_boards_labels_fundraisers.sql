-- TV menu boards in the shops, the ingredients line for take-home pint labels, and fundraiser nights.

-- a menu for a TV in a shop: its own link, so each shop's TV shows that shop's stock
create table menu_boards (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  location_id uuid references locations(id) on delete cascade,      -- null: stock across every shop
  name text not null check (length(name) between 1 and 60),
  token text not null unique,
  enabled boolean not null default true,
  sold_out text not null default 'hide' check (sold_out in ('hide','cross')),
  created_at timestamptz not null default now()
);
create index on menu_boards (company_id);

-- the ingredients as they go on a take-home label (the card's own "what goes in" is how to make it)
alter table recipes add column label_ingredients text check (label_ingredients is null or length(label_ingredients) <= 1000);

-- "20% of tonight's sales go to the school"
create table fundraisers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  location_id uuid references locations(id) on delete set null,     -- null: every shop
  event_date date not null,
  start_time time not null,
  end_time time not null check (end_time > start_time),
  percent numeric(5,2) not null check (percent > 0 and percent <= 100),
  contact text check (contact is null or length(contact) <= 200),
  notes text check (notes is null or length(notes) <= 1000),
  paid_on date,
  paid_note text check (paid_note is null or length(paid_note) <= 200),
  created_at timestamptz not null default now()
);
create index on fundraisers (company_id, event_date desc);

do $$
declare t text;
begin
  foreach t in array array['menu_boards','fundraisers'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;

-- staff see tonight's fundraiser on their Home, so they can tell customers
create policy fundraisers_staff_read on fundraisers for select using (is_staff(company_id));
