-- Square Loans: money Square lends and takes back out of card sales before paying out, so the
-- repayments are on no statement. A loan here is what was agreed (amount, fixed fee, date); what has
-- been repaid is read from the books, from the transactions linked to it.
create table loans (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  principal_cents bigint not null check (principal_cents > 0),
  fee_cents bigint not null default 0 check (fee_cents >= 0),
  start_date date not null,
  account_id uuid not null references accounts(id) on delete no action,       -- the liability: what's still owed of the amount borrowed
  fee_account_id uuid not null references accounts(id) on delete no action,   -- the fee, counted as it's repaid
  from_account_id uuid not null references accounts(id) on delete no action,  -- where repayments come out of: Square's balance
  recorded_through date,                                                      -- repayments up to here were in the books before the loan was added
  created_by uuid references app_auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on loans (company_id, start_date);
create index on loans (account_id);
create index on loans (fee_account_id);
create index on loans (from_account_id);
create trigger loans_updated_at before update on loans for each row execute function set_updated_at();

create table loan_transactions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  loan_id uuid not null references loans(id) on delete cascade,
  transaction_id uuid not null references transactions(id) on delete cascade,
  kind text not null check (kind in ('deposit','repayment')),
  created_at timestamptz not null default now(),
  unique (loan_id, transaction_id)
);
create index on loan_transactions (company_id);
create index on loan_transactions (transaction_id);

do $$
declare t text;
begin
  foreach t in array array['loans','loan_transactions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;

-- What Square kept for a loan from each payout (positive: repaid; negative: given back on a refund).
-- Null until it's been read; payouts read before this column existed are read once more.
alter table bank_feed_txns add column payout_loan_cents bigint;
update bank_feed_txns set payout_loan_cents = 0 where external_id like 'square:po:%' and payout_read_at is not null and coalesce(payout_other_cents, 0) = 0;
-- the transaction that recorded it
alter table bank_feed_txns add column loan_transaction_id uuid references transactions(id) on delete set null;
create index on bank_feed_txns (loan_transaction_id) where loan_transaction_id is not null;
