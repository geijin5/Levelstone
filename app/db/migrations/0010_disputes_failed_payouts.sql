-- Card disputes (chargebacks) and payouts the bank sent back.
--
-- A dispute is followed through the balance transactions Stripe attaches to it, each booked once:
--   money taken out   a Refund-type entry marked as a dispute: A/R up, clearing down, the invoice open again
--   money returned    a payment into clearing, applied to the invoice again (the dispute was won)
--   the dispute fee   a journal entry against the fee account (and back, if Stripe returns it)
-- A failed payout puts back what its transfer moved: a transfer from the bank to clearing.

create table stripe_disputes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  stripe_dispute_id text not null unique,
  online_payment_id uuid references online_payments(id) on delete set null,
  invoice_id uuid references transactions(id) on delete set null,
  status text not null,                       -- Stripe's: warning_needs_response, needs_response, under_review, won, lost...
  reason text,
  amount_cents bigint not null,
  respond_by date,
  taken_cents bigint not null default 0,      -- booked out of clearing
  returned_cents bigint not null default 0,   -- booked back in
  fee_cents bigint not null default 0,        -- dispute fees net of any returned
  booked_balance_transactions text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on stripe_disputes (company_id, created_at desc);
create index on stripe_disputes (online_payment_id);
create index on stripe_disputes (invoice_id);
create trigger stripe_disputes_updated_at before update on stripe_disputes for each row execute function set_updated_at();
alter table stripe_disputes enable row level security;
create policy stripe_disputes_read on stripe_disputes for select using (has_company_role(company_id));
grant select on stripe_disputes to authenticated;
revoke insert, update, delete on stripe_disputes from authenticated;

alter table stripe_payouts add column status text not null default 'paid' check (status in ('paid','failed'));
alter table stripe_payouts add column failure_message text;
alter table stripe_payouts add column reversal_transaction_id uuid references transactions(id) on delete set null;
create index on stripe_payouts (reversal_transaction_id);
