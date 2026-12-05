-- Attachments finishing: files go straight from the browser to storage (so a big file never passes
-- through the app's own request limit), then the app checks what arrived. Until that check, the
-- row is 'pending': listed nowhere, linked to nothing, and swept by the daily cleanup if it never
-- finishes. The upload token is random, stored only as a hash, and cleared once the file is in.
alter table attachments add column upload_status text not null default 'ready' check (upload_status in ('pending','ready'));
alter table attachments add column upload_token_hash text;
alter table attachments add constraint attachments_pending_has_token check (upload_status = 'ready' or upload_token_hash is not null);
create index attachments_pending on attachments (created_at) where upload_status = 'pending';
