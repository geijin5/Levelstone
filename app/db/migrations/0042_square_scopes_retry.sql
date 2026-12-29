-- A Square sign-in again didn't clear "needs customer permissions", so rewards stayed stopped after it.
-- Clear it once: the next sync asks Square, and sets it again only if the permissions are still missing.
update bank_connections set customers_error = null, rewards_field_at = null where customers_error = 'scopes';
