-- Self-hosting: what the server setup checklist knows (Settings, Server setup).
--   cron         the daily job's last run, written by /api/cron/cleanup
--   backup       the last nightly backup, written by deploy/scripts/backup.sh
--   email_test   the last test email that went out, email_error the last that didn't
--   key_saved, offsite_backups, vm_backups, dismissed   the owner's own ticks
-- Server-only: no grants to authenticated, and RLS with no policies.
create table server_status (
  key text primary key check (key ~ '^[a-z_]{1,40}$'),
  at timestamptz not null default now(),
  detail text check (length(detail) <= 500)
);
alter table server_status enable row level security;
revoke all on server_status from authenticated;
