-- Low stock and purchase orders: when to reorder an inventory item and how many, when we last
-- warned about it (reorder_point itself was in the first schema) (cleared once it's restocked), and the two new kinds of email.
alter table items add constraint items_reorder_point_check check (reorder_point is null or reorder_point >= 0);
alter table items add column reorder_qty numeric(18,4) check (reorder_qty is null or reorder_qty > 0);
alter table items add column low_stock_alerted_at timestamptz;
alter table email_messages drop constraint if exists email_messages_kind_check;
alter table email_messages add constraint email_messages_kind_check
  check (kind in ('invoice','estimate','sales_receipt','statement','reminder','payment_receipt','invite','year_end_review','year_end_pack','estimated_tax','purchase_order','low_stock'));
