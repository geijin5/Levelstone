-- Stock, part two: shopping lists, moving stock between shops, what each Square item earns,
-- and Square's item sales kept for the best-sellers report.

-- where an item is bought, how many to bring it back up to, and what one unit costs
alter table stock_items add column buy_from text check (buy_from is null or length(buy_from) <= 60);
alter table stock_items add column order_up_to numeric(14,3) check (order_up_to is null or order_up_to > 0);
alter table stock_items add column unit_cost_cents numeric(14,3) check (unit_cost_cents is null or unit_cost_cents >= 0);

-- a move between shops is two moves, out of one and into the other, sharing a transfer id
alter table stock_moves drop constraint stock_moves_kind_check;
alter table stock_moves add constraint stock_moves_kind_check check (kind in ('received','used','sold','returned','count','waste','moved'));
alter table stock_moves add column transfer_id uuid;
create index on stock_moves (transfer_id) where transfer_id is not null;

-- what Square charges for an item or add-on, for profit per item
alter table stock_square_catalog add column price_cents bigint;

-- every Square order line (and add-on, and refund), for best sellers. Money is before discounts and tax.
create table square_sales (
  company_id uuid not null references companies(id) on delete cascade,
  connection_id uuid not null references bank_connections(id) on delete cascade,
  ref text not null,                                                -- the order line, read once
  order_id text not null,
  location_id uuid references locations(id) on delete set null,
  square_location_id text,
  closed_at timestamptz not null,
  object_id text,                                                   -- the Square variation or modifier
  kind text not null check (kind in ('item','addon')),
  name text not null,
  option_name text,
  qty numeric(14,3) not null,                                       -- refunds are negative
  gross_cents bigint not null,
  primary key (company_id, ref)
);
create index on square_sales (company_id, closed_at);
create index on square_sales (connection_id);

-- item sales now read back 90 days for the report, so every connection starts over. Stock isn't
-- taken off twice: a line counts only after its link was made, and each line only once.
update bank_connections set orders_synced_at = null where provider = 'square';

alter table square_sales enable row level security;
create policy square_sales_read on square_sales for select using (has_company_role(company_id));
create policy square_sales_write on square_sales for all
  using (has_company_role(company_id, array['admin','standard','accountant']))
  with check (has_company_role(company_id, array['admin','standard','accountant']));
grant select, insert, update, delete on square_sales to authenticated;
