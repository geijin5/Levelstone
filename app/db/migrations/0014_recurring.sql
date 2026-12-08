-- Recurring transactions: who set a template up (it runs as them) and why its last run didn't
-- make anything. transactions.recurring_template_id already records which template made each one.
alter table recurring_templates add column created_by uuid references app_auth.users(id) on delete set null;
alter table recurring_templates add column last_error text;
