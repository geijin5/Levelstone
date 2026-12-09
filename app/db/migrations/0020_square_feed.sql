-- Square as a feed of its own, signed in through Square's OAuth (services/square-feed.ts), next to Plaid.
alter table bank_connections drop constraint if exists bank_connections_provider_check;
alter table bank_connections add constraint bank_connections_provider_check check (provider in ('plaid','square'));
