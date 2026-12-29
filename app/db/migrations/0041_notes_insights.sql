-- Shift notes between shifts, and "we miss you" emails to rewards members who haven't been in.

create table shift_notes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  location_id uuid references locations(id) on delete cascade,   -- null: every shop
  body text not null check (length(body) between 1 and 1000),
  author text not null default '' check (length(author) <= 80),     -- who left it, as shown (staff can't read the member list)
  created_by uuid references app_auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid references app_auth.users(id) on delete set null
);
create index on shift_notes (company_id, created_at desc);

alter table shift_notes enable row level security;
create policy shift_notes_read on shift_notes for select using (has_company_role(company_id) or is_staff(company_id));
create policy shift_notes_insert on shift_notes for insert
  with check ((has_company_role(company_id, array['admin','standard','accountant']) or is_staff(company_id)) and created_by = app_auth.uid());
create policy shift_notes_update on shift_notes for update
  using (has_company_role(company_id, array['admin','standard','accountant']) or is_staff(company_id))
  with check (has_company_role(company_id, array['admin','standard','accountant']) or is_staff(company_id));
create policy shift_notes_delete on shift_notes for delete
  using (has_company_role(company_id, array['admin','standard']) or (is_staff(company_id) and created_by = app_auth.uid()));
grant select, insert, update, delete on shift_notes to authenticated;

alter table rewards_members add column missed_sent_at timestamptz;   -- the last "we miss you" email

alter table email_messages drop constraint if exists email_messages_kind_check;
alter table email_messages add constraint email_messages_kind_check
  check (kind in ('invoice','estimate','sales_receipt','statement','reminder','payment_receipt','invite','year_end_review','year_end_pack','estimated_tax','purchase_order','low_stock','portal','weekly_summary','stock_alert','rewards_card','rewards_birthday','catering_reminder','rewards_missyou'));
