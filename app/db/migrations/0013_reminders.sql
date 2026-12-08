-- Overdue invoice reminders: a customer can be left out of them.
alter table contacts add column send_reminders boolean not null default true;

-- Quarterly estimated tax reminders to the business.
alter table email_messages drop constraint if exists email_messages_kind_check;
alter table email_messages add constraint email_messages_kind_check
  check (kind in ('invoice','estimate','sales_receipt','statement','reminder','payment_receipt','invite','year_end_review','year_end_pack','estimated_tax'));
