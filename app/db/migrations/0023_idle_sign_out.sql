-- Sign out after a while with no activity. Each person picks their own limit on the Account page;
-- 0 means never (a session then lasts its full 30 days). Choices are in src/lib/auth/idle.ts.
alter table app_auth.users add column idle_minutes integer not null default 30 check (idle_minutes between 0 and 1440);
