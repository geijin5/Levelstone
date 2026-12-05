-- Getting paid by card and connected bank feeds.
--
-- Levelstone is free and takes no cut of payments. Each business connects its own Stripe account
-- (Stripe Connect, the business is the merchant and pays Stripe's fees), and its customers pay
-- invoices into that account. Bank feeds come through Plaid under the operator's Plaid keys.

-- one Stripe account per business. Written by the server only (onboarding and the account.updated
-- webhook); members can read whether card payments are on.
create table payment_accounts (
  company_id uuid primary key references companies(id) on delete cascade,
  stripe_account_id text not null unique,
  charges_enabled boolean not null default false,
  payouts_enabled boolean not null default false,
  details_submitted boolean not null default false,
  accept_online boolean not null default true,   -- the admin's switch for the Pay button
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger payment_accounts_updated_at before update on payment_accounts for each row execute function set_updated_at();
alter table payment_accounts enable row level security;
create policy payment_accounts_read on payment_accounts for select using (has_company_role(company_id));
grant select on payment_accounts to authenticated;
revoke insert, update, delete on payment_accounts from authenticated;

-- which connected account took the payment, and the Checkout session that started it
alter table online_payments add column stripe_account_id text;
alter table online_payments add column checkout_session_id text;

-- Plaid access tokens: encrypted (AES-256-GCM, DATA_ENCRYPTION_KEY) in a table nobody but the
-- server can read, the same way company_secrets works. The plan was Supabase Vault; this works on
-- any Postgres, PGlite included.
alter table bank_connections drop column access_token_secret_id;
create table bank_connection_secrets (
  connection_id uuid primary key references bank_connections(id) on delete cascade,
  access_token_enc text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger bank_connection_secrets_updated_at before update on bank_connection_secrets for each row execute function set_updated_at();
alter table bank_connection_secrets enable row level security;   -- no policies: server only
revoke all on bank_connection_secrets from authenticated;

-- a connection is created and changed by the server after it has checked the person's role; members
-- read it to see the status. Bank accounts keep the general write policy (they're mapped by hand).
revoke insert, update, delete on bank_connections from authenticated;
