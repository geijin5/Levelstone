-- Plaid is gone: banks come in as statement uploads, and Square keeps its own feed.
-- Any Plaid connection left is removed with its saved token. The accounts it fed stay, with every
-- line already brought in, and take statement uploads again (bank_accounts.connection_id goes null).
delete from bank_connections where provider = 'plaid';
alter table bank_connections drop constraint if exists bank_connections_provider_check;
alter table bank_connections add constraint bank_connections_provider_check check (provider in ('square'));
