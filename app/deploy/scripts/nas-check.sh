#!/bin/sh
# Checks the NAS connection: makes a backup now and shows what's on the NAS.
# Run from the deploy folder: ./scripts/nas-check.sh
set -u
cd "$(dirname "$0")/.."
echo "Connecting to the NAS and making a backup..."
docker compose up -d backup || { echo "Couldn't start the backup service with the NAS attached. Check the NAS_ settings in .env, and that the NAS is on."; exit 1; }
if ! docker compose exec -T backup test -d /nas; then
  echo "No NAS is attached. In .env, set COMPOSE_FILE (e.g. docker-compose.yml:nas-smb.yml), then run this again."
  exit 1
fi
if docker compose exec -T backup sh /backup.sh; then
  echo
  echo "Backups on the NAS:"
  docker compose exec -T backup sh -c 'ls -lh /nas/levelstone | tail -n 6'
  echo
  echo "It works. Settings, Server setup in Levelstone now shows backups reaching the NAS."
else
  echo "The backup ran, but copying to the NAS failed. See the messages above."
  exit 1
fi
