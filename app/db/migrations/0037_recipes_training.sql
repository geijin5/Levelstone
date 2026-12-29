-- Recipe cards (how each drink and sundae is made, with its allergens), a training list each new
-- person ticks off, and a plan of which flavors run in which month.

create table recipes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  category text not null default 'Drinks' check (length(category) between 1 and 40),
  size text check (size is null or length(size) <= 60),
  ingredients text check (ingredients is null or length(ingredients) <= 2000),  -- one a line
  steps text check (steps is null or length(steps) <= 4000),                    -- one a line
  notes text check (notes is null or length(notes) <= 500),
  -- the nine major allergens, plus gluten and caffeine, which customers ask about too
  allergens text[] not null default '{}' check (allergens <@ array['milk','eggs','peanuts','tree_nuts','soy','wheat','gluten','fish','shellfish','sesame','caffeine']),
  may_contain text[] not null default '{}' check (may_contain <@ array['milk','eggs','peanuts','tree_nuts','soy','wheat','gluten','fish','shellfish','sesame','caffeine']),
  photo_path text,
  stock_item_id uuid references stock_items(id) on delete set null,             -- a flavor's card, made from Stock
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, name)
);
create trigger recipes_updated_at before update on recipes for each row execute function set_updated_at();

create table training_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  section text not null default 'Getting started' check (length(section) between 1 and 40),
  text text not null check (length(text) between 1 and 200),
  details text check (details is null or length(details) <= 500),
  position int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index on training_items (company_id, position);

-- a person has done a training job; the owner can sign it off
create table training_done (
  company_id uuid not null references companies(id) on delete cascade,
  item_id uuid not null references training_items(id) on delete cascade,
  user_id uuid not null references app_auth.users(id) on delete cascade,
  done_at timestamptz not null default now(),
  signed_off_by uuid references app_auth.users(id) on delete set null,
  signed_off_at timestamptz,
  primary key (item_id, user_id)
);
create index on training_done (company_id, user_id);

create table flavor_plans (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  location_id uuid references locations(id) on delete cascade,                  -- null: every shop
  name text not null check (length(name) between 1 and 60),
  stock_item_id uuid references stock_items(id) on delete set null,
  note text check (note is null or length(note) <= 200),
  created_at timestamptz not null default now()
);
create index on flavor_plans (company_id, month);

do $$
declare t text;
begin
  foreach t in array array['recipes','training_items','training_done','flavor_plans'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;
-- staff read the cards and the training list, and tick off their own training
create policy recipes_staff_read on recipes for select using (is_staff(company_id));
create policy training_items_staff_read on training_items for select using (is_staff(company_id));
create policy training_done_own_read on training_done for select using (user_id = app_auth.uid() and is_staff(company_id));
create policy training_done_own_insert on training_done for insert with check (user_id = app_auth.uid() and is_staff(company_id) and signed_off_by is null);
create policy training_done_own_delete on training_done for delete using (user_id = app_auth.uid() and is_staff(company_id) and signed_off_by is null);
