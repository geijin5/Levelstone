-- Stock: what the shops keep on hand (ice cream, loaded tea, cones, Red Bull, syrups), counted apart
-- from the books. Nothing here posts to an account: what stock cost is already in the books from the
-- expenses that bought it. Quantities move by scanning, counting and Square sales.
create table stock_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  unit text not null default 'each' check (length(unit) between 1 and 30),
  made_here boolean not null default false,                         -- labelled here; otherwise the maker's barcode
  reorder_at numeric(14,3) check (reorder_at is null or reorder_at >= 0),
  shelf_days int check (shelf_days is null or shelf_days between 1 and 3650), -- "use by" on its labels
  is_active boolean not null default true,
  created_by uuid references app_auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, name)
);
create trigger stock_items_updated_at before update on stock_items for each row execute function set_updated_at();

-- a barcode that means an item: a can's and a case's barcode can both be Red Bull, 1 and 24 a scan
create table stock_barcodes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  stock_item_id uuid not null references stock_items(id) on delete cascade,
  code text not null check (code ~ '^[!-~]{1,48}$'),
  per_scan numeric(14,3) not null default 1 check (per_scan > 0),
  label text check (label is null or length(label) <= 40),
  created_at timestamptz not null default now(),
  unique (company_id, code)
);
create index on stock_barcodes (stock_item_id);

-- every change to a count; on hand is their sum, per item and location
create table stock_moves (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  stock_item_id uuid not null references stock_items(id) on delete cascade,
  location_id uuid references locations(id) on delete set null,
  qty numeric(14,3) not null check (qty <> 0),
  kind text not null check (kind in ('received','used','sold','returned','count','waste')),
  source text not null default 'manual' check (source in ('scan','manual','square')),
  external_ref text,                                                -- a Square order line, read once
  note text check (note is null or length(note) <= 300),
  occurred_at timestamptz not null default now(),
  created_by uuid references app_auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index on stock_moves (company_id, external_ref) where external_ref is not null;
create index on stock_moves (stock_item_id, location_id);
create index on stock_moves (company_id, occurred_at desc);
create index on stock_moves (location_id) where location_id is not null;

-- what a Square item or add-on uses up each time it's sold: a cone, a scoop's share of a tub, a Red Bull
create table stock_square_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  connection_id uuid not null references bank_connections(id) on delete cascade,
  object_id text not null,                                          -- a Square item variation or modifier
  stock_item_id uuid not null references stock_items(id) on delete cascade,
  per_sale numeric(14,3) not null check (per_sale > 0),
  created_at timestamptz not null default now(),                    -- sales before this aren't taken off
  unique (connection_id, object_id, stock_item_id)
);
create index on stock_square_links (company_id);
create index on stock_square_links (stock_item_id);

-- Square's items and add-ons as last read, to link them
create table stock_square_catalog (
  company_id uuid not null references companies(id) on delete cascade,
  connection_id uuid not null references bank_connections(id) on delete cascade,
  object_id text not null,
  kind text not null check (kind in ('variation','modifier')),
  name text not null,
  option_name text,
  sku text,
  upc text,
  seen_at timestamptz not null default now(),
  primary key (connection_id, object_id)
);
create index on stock_square_catalog (company_id);

-- item sales are read separately from the money, with their own place and their own trouble
alter table bank_connections add column orders_synced_at timestamptz;
alter table bank_connections add column orders_error text;

do $$
declare t text;
begin
  foreach t in array array['stock_items','stock_barcodes','stock_moves','stock_square_links','stock_square_catalog'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;
