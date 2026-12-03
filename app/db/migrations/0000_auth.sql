-- Accounts, sessions and sign-in tokens: our own auth, in its own schema.
-- Not Supabase's `auth` schema (Supabase reserves it for its own users table), so this runs
-- unchanged on PGlite (dev/tests), Supabase Postgres or Neon.
--
-- The app never reads these tables as a user: src/lib/auth/* uses the owner connection.
-- RLS policies call app_auth.uid(), which reads the user id the server sets per DB transaction
-- (src/lib/db/core.ts userDb()).

create schema if not exists app_auth;

create table app_auth.users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and length(email) between 3 and 254 and position('@' in email) > 1),
  password_hash text,                      -- scrypt, see src/lib/auth/password.ts
  email_verified_at timestamptz,
  password_changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- the browser holds a random token; we store only its sha256, so a database leak can't sign anyone in
create table app_auth.sessions (
  id text primary key,                     -- sha256(token), hex
  user_id uuid not null references app_auth.users(id) on delete cascade,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index on app_auth.sessions (user_id);
create index on app_auth.sessions (expires_at);

-- one-time links sent by email
create table app_auth.tokens (
  id text primary key,                     -- sha256(token), hex
  user_id uuid not null references app_auth.users(id) on delete cascade,
  purpose text not null check (purpose in ('verify_email','sign_in','reset_password')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index on app_auth.tokens (user_id, purpose);
create index on app_auth.tokens (expires_at);

-- fixed-window counters for sign in, sign up and anything that sends email
create table app_auth.rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (key, window_start)
);
create index on app_auth.rate_limits (window_start);

-- every account email we send; status 'failed' after the last retry is the dead-letter list
create table app_auth.system_emails (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references app_auth.users(id) on delete set null,
  template text not null,
  status text not null default 'queued' check (status in ('queued','sent','failed')),
  attempts integer not null default 0,
  provider_message_id text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on app_auth.system_emails (status, created_at);
create index on app_auth.system_emails (user_id);

create or replace function app_auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;

-- `authenticated` is the role every user request runs as (Supabase already has it; elsewhere we make it).
-- The connecting role must be able to SET ROLE to it.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  begin
    execute format('grant authenticated to %I', current_user);
  exception when others then null;  -- superuser, or already a member
  end;
end $$;

revoke all on schema app_auth from public;
grant usage on schema app_auth to authenticated;
revoke all on all tables in schema app_auth from authenticated;
grant execute on function app_auth.uid() to authenticated;
