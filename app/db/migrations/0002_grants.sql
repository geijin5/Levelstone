-- What a signed-in user's requests may touch. RLS policies (0001) then decide which rows.
-- No default privileges on purpose: a table added later is unreachable until its migration
-- grants it, so a table without RLS can't leak by accident.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- server-only tables (RLS on with no policies already blocks them; this is belt and braces)
revoke all on webhook_events, company_secrets, _migrations from authenticated;
-- companies are created only through create_company(); members only via admin policies
revoke insert, delete on companies from authenticated;
-- the audit trail is written by the audit trigger only, and never edited
revoke insert, update, delete on audit_events from authenticated;
