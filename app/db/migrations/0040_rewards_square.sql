-- The rewards club on the Square register: a member's phone number, their Square customer, their
-- rewards written on that customer's profile, punches from Square sales, and treats given there with
-- a Square discount named "Rewards" or "Birthday".

alter table rewards_members add column phone text check (phone is null or phone ~ '^\+[1-9][0-9]{6,14}$');   -- E.164
create unique index on rewards_members (company_id, phone) where phone is not null;
alter table rewards_members add column square_customer_id text;
alter table rewards_members add column square_status text;          -- what was last written on the Square profile
alter table rewards_members add column square_synced_at timestamptz;
create unique index on rewards_members (company_id, square_customer_id) where square_customer_id is not null;

-- punches and treats from Square sales: one event per sale, never twice
alter table rewards_events add column external_ref text;
create unique index on rewards_events (company_id, external_ref) where external_ref is not null;

alter table rewards_programs add column square_enabled boolean not null default true;

-- each Square sale with a customer on it, waiting for the rewards to look at it
create table square_order_customers (
  company_id uuid not null references companies(id) on delete cascade,
  connection_id uuid not null references bank_connections(id) on delete cascade,
  order_id text not null,
  customer_id text not null,
  location_id uuid references locations(id) on delete set null,
  closed_at timestamptz not null,
  total_cents bigint not null default 0,
  discounts text[] not null default '{}',            -- the discounts' names
  done_at timestamptz,
  primary key (company_id, order_id)
);
create index on square_order_customers (company_id) where done_at is null;

alter table square_order_customers enable row level security;
create policy square_order_customers_read on square_order_customers for select using (has_company_role(company_id));
grant select on square_order_customers to authenticated;

-- 'scopes': signed in before customers were asked for, so a new sign-in is needed for the register
alter table bank_connections add column customers_error text;
alter table bank_connections add column rewards_field_at timestamptz;   -- when the Rewards profile field was made in Square

-- customers the cashier adds to a Square sale join the club by themselves (when switched on), so a
-- member may have only a phone number until they sign up with it
alter table rewards_programs add column square_auto_join boolean not null default false;
alter table rewards_programs add column square_auto_join_since timestamptz;   -- only sales from then on
alter table rewards_members alter column email drop not null;
alter table rewards_members add constraint rewards_members_reachable check (email is not null or phone is not null or square_customer_id is not null);
