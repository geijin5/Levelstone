#!/bin/sh
# Nightly backup: the whole database (pg_dump custom format) and the uploaded files, kept
# BACKUP_KEEP_DAYS days in deploy/backups. With a NAS connected (nas-*.yml), each backup is also
# copied to it and kept there NAS_KEEP_DAYS days. Restore: see SELF-HOSTING.md.
set -eu
OUT=${BACKUP_DIR:-/backups}
DATA=${DATA_DIR:-/data}
NAS=${NAS_DIR:-/nas}
stamp=$(date +%Y%m%d-%H%M)
db="levelstone-db-$stamp.dump"
files="levelstone-files-$stamp.tar.gz"

pg_dump -Fc -f "$OUT/$db"
tar -czf "$OUT/$files" -C "$DATA" .
find "$OUT" -name 'levelstone-*' -type f -mtime +"${BACKUP_KEEP_DAYS:-14}" -delete
size=$(du -ch "$OUT/$db" "$OUT/$files" | tail -1 | cut -f1)
detail="$stamp, $size"

# the NAS copy: written under a temporary name first, so a half-copied file never looks like a backup
nas_failed=0
if [ -d "$NAS" ]; then
  if mkdir -p "$NAS/levelstone" \
    && cp "$OUT/$db" "$NAS/levelstone/.$db.part" && mv "$NAS/levelstone/.$db.part" "$NAS/levelstone/$db" \
    && cp "$OUT/$files" "$NAS/levelstone/.$files.part" && mv "$NAS/levelstone/.$files.part" "$NAS/levelstone/$files" \
    && cmp -s "$OUT/$db" "$NAS/levelstone/$db"; then
    find "$NAS/levelstone" -name 'levelstone-*' -type f -mtime +"${NAS_KEEP_DAYS:-30}" -delete || true
    detail="$detail, copied to NAS"
    echo "copied to the NAS: $NAS/levelstone"
  else
    rm -f "$NAS/levelstone/.$db.part" "$NAS/levelstone/.$files.part" 2>/dev/null || true
    detail="$detail, NAS copy failed"
    nas_failed=1
    echo "NAS copy FAILED: is the NAS on, and the share writable?" >&2
  fi
fi

# for Settings, Server setup in the app: when the last backup was, and whether it reached the NAS
psql -q -c "insert into server_status (key, at, detail) values ('backup', now(), '$detail') on conflict (key) do update set at = now(), detail = excluded.detail" || true
echo "$(date -Iseconds) backup done: $db, $files ($detail)"
exit $nas_failed
