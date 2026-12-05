-- Sales finishing: customers can be marked tax-exempt, with a reason from a fixed list and
-- the certificate or permit number that backs it. A taxable customer has neither.
alter table contacts add column tax_exemption_details text check (char_length(tax_exemption_details) <= 100);
update contacts set tax_exemption_reason = null where taxable;
alter table contacts add constraint contacts_tax_exemption_reason check (tax_exemption_reason in
  ('resale','nonprofit','government','agriculture','manufacturing','medical','out_of_state','other'));
alter table contacts add constraint contacts_exempt_has_reason check (taxable or tax_exemption_reason is not null);
alter table contacts add constraint contacts_taxable_no_reason check (not taxable or (tax_exemption_reason is null and tax_exemption_details is null));
