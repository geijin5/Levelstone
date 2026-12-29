-- Shop staff: a role for people who work the counter. They do checklists, scan and count stock,
-- book catering and read feedback, and see nothing else: no bank, sales, expenses or reports.
--
-- The database enforces it. has_company_role(cid) with no roles named (what every "_read" policy
-- uses) now means "any member except staff", so staff can read no table unless a policy below says
-- so. That holds for tables added later too: a new table is closed to staff until it's opened here.

alter table company_members drop constraint company_members_role_check;
alter table company_members add constraint company_members_role_check check (role in ('admin','standard','accountant','reports_only','time_only','staff'));
alter table invitations drop constraint invitations_role_check;
alter table invitations add constraint invitations_role_check check (role in ('admin','standard','accountant','reports_only','time_only','staff'));

create or replace function has_company_role(cid uuid, roles text[] default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from company_members m
    where m.company_id = cid
      and m.user_id = app_auth.uid()
      and m.status = 'active'
      and (case when roles is null then m.role <> 'staff' else m.role = any (roles) end)
  );
$$;

create or replace function is_staff(cid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select has_company_role(cid, array['staff']);
$$;

-- their own company and their own membership
create policy companies_staff_read on companies for select using (is_staff(id));
create policy members_own_read on company_members for select using (user_id = app_auth.uid());

-- what staff read
do $$
declare t text;
begin
  foreach t in array array[
    'locations','items','stock_items','stock_barcodes','stock_moves','stock_alert_state','stock_counts','stock_count_lines',
    'checklists','checklist_items','checklist_runs','checklist_checks','weather_places','weather_days',
    'catering_orders','catering_lines','catering_stock',
    'feedback_pages','flavor_polls','flavor_poll_options','flavor_votes','feedback'] loop
    execute format('create policy %I on %I for select using (is_staff(company_id))', t || '_staff_read', t);
  end loop;
end $$;

-- what staff do
do $$
declare t text;
begin
  foreach t in array array['stock_counts','stock_count_lines','checklist_runs','checklist_checks','catering_orders','catering_lines','catering_stock'] loop
    execute format('create policy %I on %I for all using (is_staff(company_id)) with check (is_staff(company_id))', t || '_staff_write', t);
  end loop;
end $$;
-- stock: scan in and out, count, move between shops; undo only their own changes
create policy stock_moves_staff_insert on stock_moves for insert with check (is_staff(company_id) and created_by = app_auth.uid());
create policy stock_moves_staff_delete on stock_moves for delete using (is_staff(company_id) and created_by = app_auth.uid());

-- customers (not vendors or employees), to book catering; they can add a customer, not edit one
create policy contacts_staff_read on contacts for select using (is_staff(company_id) and kind = 'customer');
create policy contacts_staff_insert on contacts for insert with check (is_staff(company_id) and kind = 'customer');

-- an invoice made from a catering order, so its status shows on the order (making invoices stays with the owner)
create policy transactions_staff_read on transactions for select
  using (is_staff(company_id) and exists (select 1 from catering_orders o where o.company_id = transactions.company_id and transactions.id in (o.deposit_invoice_id, o.final_invoice_id)));

-- their own alert settings (the old policy named no roles, so it closed to staff with the change above)
drop policy alert_prefs_own on alert_prefs;
create policy alert_prefs_own on alert_prefs for all
  using (user_id = app_auth.uid() and (has_company_role(company_id) or is_staff(company_id)))
  with check (user_id = app_auth.uid() and (has_company_role(company_id) or is_staff(company_id)));
