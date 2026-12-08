-- Year-end: the tax form line each income and expense account goes on, and the two year-end emails.
--
-- accounts.tax_line is the user's own choice, as "<form>:<line>" (for example "schedule_c:8"). Null
-- means automatic: the app picks a line from the account's type, detail type and name. A choice
-- made for another form is ignored, so switching forms never mislabels anything.
-- The company's form is companies.settings.tax_form; unset means the default for its business type.

alter table accounts add column tax_line text check (tax_line is null or tax_line ~ '^[a-z0-9_]+:[a-z0-9_]+$');

-- year_end_review: a month before the fiscal year ends, a reminder to check the books.
-- year_end_pack: two days after it ends, the tax worksheet and the year's statements.
-- Both are logged per company and fiscal year (idempotency key year-end:<kind>:<company>:<year end>).
alter table email_messages drop constraint email_messages_kind_check;
alter table email_messages add constraint email_messages_kind_check
  check (kind in ('invoice','estimate','sales_receipt','statement','reminder','payment_receipt','invite','year_end_review','year_end_pack'));
