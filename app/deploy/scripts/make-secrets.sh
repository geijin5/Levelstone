#!/bin/sh
# Fills in the random secrets in deploy/.env (made from .env.example if it isn't there yet).
# Run once, from the deploy folder: ./scripts/make-secrets.sh
set -eu
cd "$(dirname "$0")/.."
[ -f .env ] || cp .env.example .env
rand() { openssl rand -base64 "$1" | tr -d '\n'; }
hex() { openssl rand -hex "$1"; }
set_if_empty() {
  if grep -qE "^$1=$" .env; then
    sed -i "s|^$1=$|$1=$2|" .env && echo "set $1"
  fi
}
set_if_empty POSTGRES_PASSWORD "$(hex 24)"
set_if_empty CRON_SECRET "$(hex 32)"
set_if_empty DATA_ENCRYPTION_KEY "$(rand 32)"
set_if_empty INBOUND_EMAIL_SECRET "$(hex 24)"
chmod 600 .env
echo "Done. Now edit .env for your domain, email and Cloudflare tunnel token."
echo "Keep a copy of DATA_ENCRYPTION_KEY somewhere safe: without it, saved tax IDs can't be read."
