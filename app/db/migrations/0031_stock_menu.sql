-- A public menu feed: the shop's website shows each flavor as available or sold out, from Stock.
-- It shares names and yes/no only, never counts, at a link with a long random token that can be
-- replaced or turned off.
create table stock_menus (
  company_id uuid primary key references companies(id) on delete cascade,
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{20,64}$'),
  enabled boolean not null default true,
  location_id uuid references locations(id) on delete set null,   -- the shop the website shows; null: all shops
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger stock_menus_updated_at before update on stock_menus for each row execute function set_updated_at();

alter table stock_items add column on_menu boolean not null default false;
alter table stock_items add column menu_name text check (menu_name is null or length(menu_name) between 1 and 60);
alter table stock_items add column menu_group text check (menu_group is null or length(menu_group) between 1 and 40);

alter table stock_menus enable row level security;
create policy stock_menus_read on stock_menus for select using (has_company_role(company_id));
create policy stock_menus_write on stock_menus for all
  using (has_company_role(company_id, array['admin','standard']))
  with check (has_company_role(company_id, array['admin','standard']));
grant select, insert, update, delete on stock_menus to authenticated;
