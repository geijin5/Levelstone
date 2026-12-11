-- Locations: which shop (or branch) each transaction belongs to, for a profit and loss per location.
-- transactions.location_id has been in the schema since 0001; this makes it fill itself in:
--   * a bank or card account can have a location: money in and out of it is that location's
--   * a Square location maps to one of yours: its sales, fees and payouts come in tagged
--   * a bank line carries its location onto the transaction it becomes
-- Anything can still be changed by hand on the transaction's page.

create unique index if not exists locations_name_unique on locations (company_id, lower(name)) where parent_id is null;

alter table accounts add column location_id uuid references locations(id) on delete set null;
create index on accounts (location_id) where location_id is not null;

alter table bank_feed_txns add column location_id uuid references locations(id) on delete set null;
-- the source's own place for the line (a Square location id), kept so a mapping made later still applies
alter table bank_feed_txns add column source_location text;
create index on bank_feed_txns (bank_account_id, source_location) where source_location is not null;

-- Square location id → location in the books, set on Banking → Connections
alter table bank_connections add column location_map jsonb not null default '{}';

create index if not exists transactions_location on transactions (company_id, location_id) where location_id is not null;

-- a new transaction with no location takes its bank or card account's
create or replace function transactions_default_location() returns trigger language plpgsql as $$
begin
  if new.location_id is null and new.account_id is not null then
    select a.location_id into new.location_id from accounts a where a.id = new.account_id;
  end if;
  return new;
end $$;
create trigger transactions_default_location before insert on transactions for each row execute function transactions_default_location();

-- a bank line added to the books hands its location to the transaction (if that has none yet)
create or replace function feed_line_location() returns trigger language plpgsql as $$
begin
  if new.resolved_transaction_id is not null and new.location_id is not null
     and (old.resolved_transaction_id is distinct from new.resolved_transaction_id or old.location_id is distinct from new.location_id) then
    update transactions set location_id = new.location_id where id = new.resolved_transaction_id and location_id is null;
  end if;
  return new;
end $$;
create trigger bank_feed_txns_location after update of resolved_transaction_id, location_id on bank_feed_txns for each row execute function feed_line_location();

-- Square's names for its locations, saved at each sync, to show beside the mapping
alter table bank_connections add column location_names jsonb not null default '{}';

-- people in the books may map Square locations and ask for the history to be read again (the row
-- policies still limit them to their own company); everything else on a connection stays server-only
grant update (location_map, sync_cursor) on bank_connections to authenticated;
