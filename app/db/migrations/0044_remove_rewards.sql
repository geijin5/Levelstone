-- The rewards club is taken out. What it wrote in Square is listed here first, so the quick job can
-- take it back out there (the "Rewards:" note line, the treat-ready group, the hidden Rewards field),
-- then the club's tables go.
create table square_rewards_cleanup (
  id bigserial primary key,
  connection_id uuid not null references bank_connections(id) on delete cascade,
  kind text not null check (kind in ('note','group','field')),
  ref text not null,           -- a customer id, a group id, or the field's key
  tries int not null default 0
);
alter table square_rewards_cleanup enable row level security;   -- only the server's own jobs read it

insert into square_rewards_cleanup (connection_id, kind, ref)
  select distinct on (m.square_customer_id) c.id, 'note', m.square_customer_id
    from rewards_members m join bank_connections c on c.company_id = m.company_id and c.provider = 'square' and c.status <> 'disconnected'
   where m.square_customer_id is not null
   order by m.square_customer_id, c.created_at;
insert into square_rewards_cleanup (connection_id, kind, ref)
  select id, 'group', rewards_group_id from bank_connections where provider = 'square' and rewards_group_id is not null;
insert into square_rewards_cleanup (connection_id, kind, ref)
  select id, 'field', 'levelstone_rewards' from bank_connections where provider = 'square' and rewards_field_at is not null;

drop table if exists square_order_customers;
drop table if exists rewards_events;
drop table if exists rewards_members;
drop table if exists rewards_programs;
alter table bank_connections drop column if exists customers_error;
alter table bank_connections drop column if exists rewards_field_at;
alter table bank_connections drop column if exists rewards_group_id;
