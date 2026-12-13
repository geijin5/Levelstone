-- Two-step sign-in: after the password (or an emailed link), a six-digit code from an app on the
-- person's phone. Each person turns it on for themselves on the Account page.
alter table app_auth.users add column totp_secret_enc text;          -- encrypted with DATA_ENCRYPTION_KEY
alter table app_auth.users add column totp_enabled_at timestamptz;   -- null: off, or started and not confirmed
alter table app_auth.users add column totp_last_step bigint;         -- the newest code used, so none works twice

-- one-time codes for a lost phone; only hashes are kept
create table app_auth.backup_codes (
  user_id uuid not null references app_auth.users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, code_hash)
);

-- "don't ask on this device": the browser holds a random token, this holds its hash
create table app_auth.trusted_devices (
  id text primary key,
  user_id uuid not null references app_auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index on app_auth.trusted_devices (user_id);
create index on app_auth.trusted_devices (expires_at);

revoke all on app_auth.backup_codes, app_auth.trusted_devices from public, authenticated;

-- the short wait between the password and the code
alter table app_auth.tokens drop constraint if exists tokens_purpose_check;
alter table app_auth.tokens add constraint tokens_purpose_check check (purpose in ('verify_email','sign_in','reset_password','two_step'));
