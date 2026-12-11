-- What each Square payout paid out. Square lists the sales, fees and refunds in a payout; each of
-- those feed lines keeps the external id of its payout line ('square:po:<id>'), and the payout line
-- notes when its list was read, so it's read once.
alter table bank_feed_txns add column if not exists square_payout text;
alter table bank_feed_txns add column if not exists payout_read_at timestamptz;
alter table bank_feed_txns add column if not exists payout_other_cents bigint;
create index if not exists bank_feed_txns_square_payout on bank_feed_txns (bank_account_id, square_payout) where square_payout is not null;
