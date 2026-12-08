-- Jobs: a project or piece of work for a customer, to see what it earned and what it cost.
-- A transaction (an invoice, a bill, an expense...) can belong to one job.
create table jobs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 100),
  customer_id uuid references contacts(id) on delete set null,
  status text not null default 'active' check (status in ('active','done')),
  notes text check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index jobs_name_unique on jobs (company_id, lower(name));
create index on jobs (company_id, status);
create trigger jobs_updated_at before update on jobs for each row execute function set_updated_at();
create trigger jobs_audit after insert or update or delete on jobs for each row execute function audit_row();

alter table jobs enable row level security;
create policy jobs_read on jobs for select using (has_company_role(company_id));
create policy jobs_write on jobs for all
  using (has_company_role(company_id, array['admin','standard','accountant']))
  with check (has_company_role(company_id, array['admin','standard','accountant']));
grant select, insert, update, delete on jobs to authenticated;

alter table transactions add column job_id uuid references jobs(id) on delete set null;
create index on transactions (job_id) where job_id is not null;
