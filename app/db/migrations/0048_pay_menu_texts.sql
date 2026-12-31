-- The owner pay planner's settings, a printable price menu from Square, and text message alerts.

alter table money_plans add column pay_cushion_cents bigint check (pay_cushion_cents is null or pay_cushion_cents >= 0);
alter table money_plans add column pay_count_owed boolean not null default false;

-- the price menu: its look, and which Square items it shows, in which section
create table price_menus (
  company_id uuid primary key references companies(id) on delete cascade,
  title text check (title is null or length(title) <= 80),
  footer text check (footer is null or length(footer) <= 200),
  layout text not null default 'letter' check (layout in ('letter','sign')),
  printed_at timestamptz,
  printed_hash text                                                     -- the prices as last printed
);
create table price_menu_items (
  company_id uuid not null references companies(id) on delete cascade,
  item_name text not null check (length(item_name) between 1 and 200),  -- a Square item; its sizes are its variations
  section text not null default 'Menu' check (length(section) between 1 and 40),
  shown boolean not null default true,
  position int not null default 0,
  primary key (company_id, item_name)
);

-- text messages: a phone number, checked with a code before anything is sent to it
alter table alert_prefs add column by_sms boolean not null default false;
alter table alert_prefs add column sms_phone text check (sms_phone is null or sms_phone ~ '^\+[1-9][0-9]{7,14}$');
alter table alert_prefs add column sms_verified_at timestamptz;
alter table alert_prefs add column sms_code_hash text;
alter table alert_prefs add column sms_code_expires timestamptz;
alter table alert_prefs add column sms_code_tries int not null default 0;

do $$
declare t text;
begin
  foreach t in array array['price_menus','price_menu_items'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (has_company_role(company_id))', t || '_read', t);
    execute format($p$create policy %I on %I for all
                     using (has_company_role(company_id, array['admin','standard','accountant']))
                     with check (has_company_role(company_id, array['admin','standard','accountant']))$p$,
                   t || '_write', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;
