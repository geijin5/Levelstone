-- M5 banking from files.

-- How a reviewed bank line was settled, so Undo knows what to reverse:
--   added            a new transaction was made from the line (expense, deposit, transfer, card credit)
--   matched          tied to transactions already in the books (nothing new was made)
--   created_payment  matched to an open invoice or bill, by making the payment for it
alter table bank_feed_txns add column resolution text check (resolution in ('added','matched','created_payment'));

-- A reviewed line points at real transactions. When one of them is voided or deleted anywhere in
-- the app, the line goes back to For review, so the bank and the books never silently disagree.
create or replace function release_bank_lines() returns trigger language plpgsql as $$
declare ids uuid[];
begin
  if tg_op = 'UPDATE' and (old.voided_at is not null or new.voided_at is null) then return null; end if;
  select array_agg(id) into ids from bank_feed_txns
   where company_id = old.company_id and status = 'categorized'
     and (resolved_transaction_id = old.id
          or id in (select bank_feed_txn_id from bank_feed_matches where transaction_id = old.id));
  if ids is null then return case when tg_op = 'DELETE' then old else null end; end if;
  delete from bank_feed_matches where bank_feed_txn_id = any(ids);
  update bank_feed_txns
     set status = 'for_review', resolved_transaction_id = null, resolution = null, resolved_by = null, resolved_at = null, updated_at = now()
   where id = any(ids);
  return case when tg_op = 'DELETE' then old else null end;
end $$;

-- before delete: the foreign keys would otherwise clear the links first and the line couldn't be found
create trigger transactions_release_bank_on_delete before delete on transactions for each row execute function release_bank_lines();
create trigger transactions_release_bank_on_void after update of voided_at on transactions for each row execute function release_bank_lines();

-- finding match candidates and cross-file duplicates by date and amount
create index if not exists bank_feed_txns_match_idx on bank_feed_txns (bank_account_id, posted_date, amount_cents);

grant execute on function release_bank_lines() to authenticated;
