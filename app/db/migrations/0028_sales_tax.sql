-- Sales tax (S41, S42). The agencies, rates and combined rates were in the first schema; this adds
-- the rate a sales document was charged at, so editing it later keeps the same rate, and the tax
-- report can say which rate each sale used. A document's tax is posted to its agencies' liability
-- accounts with ledger_entries.tax_rate_id set; transactions.tax_cents holds the total.
-- Off until a company turns it on (companies.settings.sales_tax).
alter table transactions add column tax_code_id uuid references tax_codes(id) on delete no action;
create index on transactions (tax_code_id);

-- a rate's name is unique within its agency, so "State" can't be added twice by a double click
create unique index tax_rates_agency_name on tax_rates (agency_id, lower(name));
