-- Stripe's side of the money, in the books: fees, refunds and payouts.
--
-- A card payment lands in Card processor clearing at its full amount (0008). Then:
--   the fee      a journal entry: the fee account up, clearing down
--   a refund     a refund to the customer: A/R up, clearing down; the invoice opens again by that much
--   a payout     a transfer from clearing to the business's bank account
-- so clearing goes back to zero as Stripe pays out, and the bank feed's payout line matches the transfer.

-- which accounts the business wants these in; empty = the defaults (first bank account, and the
-- expense for bank charges). Written by the server only, like the rest of payment_accounts.
alter table payment_accounts add column payout_account_id uuid references accounts(id) on delete set null;
alter table payment_accounts add column fee_account_id uuid references accounts(id) on delete set null;

alter table online_payments add column stripe_charge_id text;
alter table online_payments add column fee_transaction_id uuid references transactions(id) on delete set null;
alter table online_payments add column refunded_cents bigint not null default 0 check (refunded_cents >= 0);
create index on online_payments (fee_transaction_id);

-- one row per Stripe payout we've seen, so a payout is booked once
create table stripe_payouts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  stripe_payout_id text not null unique,
  amount_cents bigint not null,            -- what Stripe sent to the bank
  ours_cents bigint not null,              -- the part from invoices paid through Levelstone
  other_count integer not null default 0,  -- Stripe activity in the payout that isn't ours
  arrival_date date not null,
  transfer_transaction_id uuid references transactions(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on stripe_payouts (company_id, arrival_date desc);
create index on stripe_payouts (transfer_transaction_id);
create trigger stripe_payouts_updated_at before update on stripe_payouts for each row execute function set_updated_at();
alter table stripe_payouts enable row level security;
create policy stripe_payouts_read on stripe_payouts for select using (has_company_role(company_id));
grant select on stripe_payouts to authenticated;
revoke insert, update, delete on stripe_payouts from authenticated;
