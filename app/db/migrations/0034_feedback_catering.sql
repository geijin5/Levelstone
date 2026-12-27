-- Customer feedback and flavor polls (a public page behind a QR code at each shop), and catering orders.

-- ── feedback ──────────────────────────────────────────────────────────────────────────────────
-- one public page per shop (or one for the business); its token is the QR code's link
create table feedback_pages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  location_id uuid references locations(id) on delete cascade,
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{16,64}$'),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index on feedback_pages (company_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- a flavor poll: one open at a time
create table flavor_polls (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  question text not null check (length(question) between 1 and 120),
  allow_ideas boolean not null default true,                          -- customers may suggest their own
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index on flavor_polls (company_id) where closed_at is null;

create table flavor_poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references flavor_polls(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  label text not null check (length(label) between 1 and 60),
  position int not null default 0
);
create index on flavor_poll_options (poll_id);

-- a vote: once per phone per poll (a random id kept in a cookie)
create table flavor_votes (
  poll_id uuid not null references flavor_polls(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  voter text not null check (voter ~ '^[A-Za-z0-9_-]{16,64}$'),
  option_id uuid references flavor_poll_options(id) on delete cascade,
  idea text check (idea is null or length(idea) between 1 and 60),
  location_id uuid references locations(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (poll_id, voter),
  check (option_id is not null or idea is not null)
);

create table feedback (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  location_id uuid references locations(id) on delete set null,
  rating int check (rating between 1 and 5),
  comment text check (comment is null or length(comment) <= 1000),
  name text check (name is null or length(name) <= 80),
  contact text check (contact is null or length(contact) <= 120),      -- an email or phone, only if they want a reply
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (rating is not null or comment is not null)
);
create index on feedback (company_id, created_at desc);

-- ── catering ──────────────────────────────────────────────────────────────────────────────────
create table catering_orders (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  customer_id uuid not null references contacts(id) on delete restrict,
  location_id uuid references locations(id) on delete set null,       -- the shop it comes from
  title text not null check (length(title) between 1 and 120),
  event_date date not null,
  start_time time,
  place text check (place is null or length(place) <= 300),           -- where it's held
  guests int check (guests is null or guests between 1 and 100000),
  notes text check (notes is null or length(notes) <= 4000),
  deposit_cents bigint not null default 0 check (deposit_cents >= 0),
  deposit_invoice_id uuid references transactions(id) on delete set null,
  final_invoice_id uuid references transactions(id) on delete set null,
  status text not null default 'open' check (status in ('open','done','cancelled')),
  created_by uuid references app_auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on catering_orders (company_id, event_date);

-- what the customer is charged for: products and services
create table catering_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references catering_orders(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  item_id uuid not null references items(id) on delete restrict,
  description text check (description is null or length(description) <= 300),
  qty numeric(14,4) not null check (qty > 0),
  rate_cents numeric(14,4) not null check (rate_cents >= 0),
  position int not null default 0
);
create index on catering_lines (order_id);

-- the stock it takes, to plan for
create table catering_stock (
  order_id uuid not null references catering_orders(id) on delete cascade,
  stock_item_id uuid not null references stock_items(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  qty numeric(14,3) not null check (qty > 0),
  primary key (order_id, stock_item_id)
);

do $$
declare t text;
begin
  foreach t in array array['feedback_pages','flavor_polls','flavor_poll_options','flavor_votes','feedback','catering_orders','catering_lines','catering_stock'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;
