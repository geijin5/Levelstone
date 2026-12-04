-- Files are part of the record: adding or deleting a receipt shows in the audit log like any other change.
create trigger attachments_audit after insert or update or delete on attachments for each row execute function audit_row();
