#!/bin/sh
# Nightly backup: the whole database (pg_dump custom format) and the uploaded files, kept
# BACKUP_KEEP_DAYS days in deploy/backups. Restore: see SELF-HOSTING.md.
set -eu
stamp=$(date +%Y%m%d-%H%M)
pg_dump -Fc -f "/backups/levelstone-db-$stamp.dump"
tar -czf "/backups/levelstone-files-$stamp.tar.gz" -C /data .
find /backups -name 'levelstone-*' -type f -mtime +"${BACKUP_KEEP_DAYS:-14}" -delete
size=$(du -ch "/backups/levelstone-db-$stamp.dump" "/backups/levelstone-files-$stamp.tar.gz" | tail -1 | cut -f1)
# for Settings, Server setup in the app: when the last backup was
psql -q -c "insert into server_status (key, at, detail) values ('backup', now(), '$stamp, $size') on conflict (key) do update set at = now(), detail = excluded.detail" || true
echo "$(date -Iseconds) backup done: levelstone-db-$stamp.dump, levelstone-files-$stamp.tar.gz"
