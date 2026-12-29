-- Square keeps API profile fields out of sight, so the rewards also go in the customer's note and a
-- "Rewards: treat ready" group. Write every linked member once more so the note and group appear.
alter table bank_connections add column rewards_group_id text;
update rewards_members set square_status = null where square_customer_id is not null;
