-- Weekly stock counts, and checklists that run once a season rather than every day.

-- a count of one shop, item by item: what Stock expected, and what was there
create table stock_counts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  location_id uuid references locations(id) on delete set null,
  started_by uuid references app_auth.users(id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  finished_by uuid references app_auth.users(id) on delete set null
);
create index on stock_counts (company_id, started_at desc);

create table stock_count_lines (
  count_id uuid not null references stock_counts(id) on delete cascade,
  stock_item_id uuid not null references stock_items(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  expected numeric(14,3) not null,
  counted numeric(14,3),                                            -- null: skipped
  move_id uuid references stock_moves(id) on delete set null,
  counted_by uuid references app_auth.users(id) on delete set null,
  counted_at timestamptz not null default now(),
  primary key (count_id, stock_item_id)
);

-- 'daily': a fresh run each day. 'season': one run at a time, carried on across days until finished
alter table checklists add column schedule text not null default 'daily' check (schedule in ('daily','season'));

do $$
declare t text;
begin
  foreach t in array array['stock_counts','stock_count_lines'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;
