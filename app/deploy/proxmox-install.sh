#!/usr/bin/env bash
# Levelstone installer for Proxmox VE. Run it in the Proxmox host's shell (your node → Shell):
#
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/geijin5/Levelstone/master/app/deploy/proxmox-install.sh)"
#
# It makes a Debian container (LXC) set up for Docker, installs Docker in it, downloads Levelstone,
# asks for your settings, and starts it. Nothing is installed on the Proxmox host itself; the only
# change to the host is (if you agree) switching it from the paid update channel to the free one.
set -euo pipefail

REPO=${LEVELSTONE_REPO:-https://github.com/geijin5/Levelstone.git}
BRANCH=${LEVELSTONE_BRANCH:-master}
NETDIR=/sys/class/net
SRC=/etc/apt/sources.list.d

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
die() { printf '\n\033[31mStopped: %s\033[0m\n' "$*" >&2; exit 1; }
ask() { # ask "question" "default" → the answer
  local a
  if [ -n "${2:-}" ]; then read -rp "  $1 [$2]: " a; else read -rp "  $1: " a; fi
  printf '%s' "${a:-${2:-}}"
}
yes_no() { # yes_no "question" y|n
  local a hint="[Y/n]"; [ "${2:-y}" = n ] && hint="[y/N]"
  read -rp "  $1 $hint: " a; a=${a:-${2:-y}}
  [[ $a =~ ^[Yy] ]]
}
# a fresh Debian container has no en_US locale: C.UTF-8 avoids a screen of perl locale warnings
in_ct() { pct exec "$CTID" -- env LANG=C.UTF-8 LC_ALL=C.UTF-8 bash -c "$1"; }

# --- 0. the right place --------------------------------------------------------------------
command -v pct >/dev/null && command -v pveam >/dev/null && command -v pvesm >/dev/null ||
  die "this isn't a Proxmox host. Run it in the Proxmox web UI: your node → Shell."
[ "$(id -u)" = 0 ] || die "run it as root (the Proxmox shell is root already)."

bold "Levelstone installer for Proxmox"
note "This makes a new container for Levelstone and installs everything inside it."

# --- 1. the host's update channel ------------------------------------------------------------
# Without a subscription, the enterprise repositories answer 401 and every `apt update` fails.
mapfile -t ENTERPRISE < <(grep -lE '^[^#]*enterprise\.proxmox\.com' "$SRC"/*.sources "$SRC"/*.list 2>/dev/null || true)
if [ "${#ENTERPRISE[@]}" -gt 0 ]; then
  bold "1. Proxmox updates"
  note "This host uses the paid (enterprise) update channel, which gives '401 Unauthorized'"
  note "without a subscription. The free channel (pve-no-subscription) is what home servers use."
  if yes_no "Switch this host to the free update channel?" y; then
    for f in "${ENTERPRISE[@]}"; do mv "$f" "$f.disabled"; note "turned off $(basename "$f")"; done
    if ! grep -qsE '^[^#]*pve-no-subscription' "$SRC"/*.sources "$SRC"/*.list; then
      SUITE=$(. /etc/os-release && echo "$VERSION_CODENAME")
      if [ -f /usr/share/keyrings/proxmox-archive-keyring.gpg ]; then
        printf 'Types: deb\nURIs: http://download.proxmox.com/debian/pve\nSuites: %s\nComponents: pve-no-subscription\nSigned-By: /usr/share/keyrings/proxmox-archive-keyring.gpg\n' "$SUITE" > "$SRC/proxmox.sources"
      else
        echo "deb http://download.proxmox.com/debian/pve $SUITE pve-no-subscription" > "$SRC/pve-no-subscription.list"
      fi
      note "added the free channel for $SUITE"
    fi
    apt-get update -qq && note "apt update works now" || note "apt update still has errors; Levelstone doesn't need it, carrying on"
  fi
fi

# --- 2. the container's settings -------------------------------------------------------------
bold "2. The container"
NEXT=$(pvesh get /cluster/nextid 2>/dev/null || echo 120)
CTID=$(ask "Container ID" "$NEXT")
[[ $CTID =~ ^[0-9]+$ ]] || die "the container ID must be a number."
pct status "$CTID" >/dev/null 2>&1 && die "container $CTID already exists. Run again and pick another ID."

mapfile -t ROOT_STORES < <(pvesm status -content rootdir 2>/dev/null | awk 'NR>1 && $3=="active" {print $1}')
[ "${#ROOT_STORES[@]}" -gt 0 ] || die "no storage here can hold containers (Datacenter → Storage, content 'Container')."
DEF_STORE=${ROOT_STORES[0]}
for s in "${ROOT_STORES[@]}"; do [ "$s" = local-lvm ] && DEF_STORE=local-lvm; done
note "Storage for containers here: ${ROOT_STORES[*]}"
STORE=$(ask "Storage for the container's disk" "$DEF_STORE")
printf '%s\n' "${ROOT_STORES[@]}" | grep -qx "$STORE" || die "'$STORE' isn't one of: ${ROOT_STORES[*]}"

mapfile -t BRIDGES < <(ls "$NETDIR" | grep -E '^vmbr' || true)
[ "${#BRIDGES[@]}" -gt 0 ] || die "no network bridge (vmbr…) found. Make one under your node → System → Network."
BRIDGE=$(ask "Network bridge" "${BRIDGES[0]}")
[ -d "$NETDIR/$BRIDGE" ] || die "there's no bridge called '$BRIDGE'. Found: ${BRIDGES[*]}"

DISK=$(ask "Disk size in GB" "32")
MEM=$(ask "Memory in MB (building needs about 3 GB)" "4096")
CORES=$(ask "CPU cores" "2")

# --- 3. Levelstone's settings ---------------------------------------------------------------
bold "3. Levelstone's settings (you can change them later in /opt/levelstone/app/deploy/.env)"
note "Your web address is the one you'll set up in Cloudflare, e.g. https://books.yourdomain.com"
while :; do
  APP_URL=$(ask "Web address" "")
  APP_URL=${APP_URL%/}
  [[ $APP_URL =~ ^https://[^/\ ]+\.[^/\ ]+$ ]] && break
  note "It must start with https:// and be a domain, e.g. https://books.yourdomain.com"
done
note ""
note "Cloudflare: Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared."
note "Copy the token (the long text after --token) and paste it here. Leave it empty to add it later."
TUNNEL=$(ask "Cloudflare tunnel token" "")
note ""
note "Email: needed to send invoices, reminders and invitations. Leave empty to set up later;"
note "until then, emails are written to the server's log (see the Server setup page)."
EMAIL_FROM=$(ask "Send email from, e.g. Your Business <books@yourdomain.com>" "")
SMTP_URL=""
[ -n "$EMAIL_FROM" ] && SMTP_URL=$(ask "SMTP address, e.g. smtp://user:password@smtp.provider.com:587" "")
for v in "$APP_URL" "$TUNNEL" "$EMAIL_FROM" "$SMTP_URL"; do
  [[ $v == *"'"* ]] && die "settings can't contain a ' (single quote). Run again, or set it later in .env."
done

# --- 4. make the container ----------------------------------------------------------------
bold "4. Making container $CTID"
TSTORE=$(pvesm status -content vztmpl 2>/dev/null | awk 'NR>1 && $3=="active" {print $1; exit}')
[ -n "$TSTORE" ] || die "no storage here can hold container templates (Datacenter → Storage, content 'Container template')."
pveam update >/dev/null || note "couldn't refresh the template list; using what's known"
TEMPLATE=$(pveam available --section system | awk '{print $2}' | grep -E '^debian-12-standard_.*_amd64\.tar\.(zst|gz|xz)$' | sort -V | tail -1)
[ -n "$TEMPLATE" ] || TEMPLATE=$(pveam available --section system | awk '{print $2}' | grep -E '^debian-13-standard_.*_amd64\.tar\.(zst|gz|xz)$' | sort -V | tail -1)
[ -n "$TEMPLATE" ] || die "couldn't find a Debian template. Check the host can reach the internet."
if ! pveam list "$TSTORE" | grep -q "$TEMPLATE"; then
  note "downloading $TEMPLATE"
  pveam download "$TSTORE" "$TEMPLATE" >/dev/null
fi
ROOTPW=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
pct create "$CTID" "$TSTORE:vztmpl/$TEMPLATE" \
  --hostname levelstone --cores "$CORES" --memory "$MEM" --swap 2048 \
  --rootfs "$STORE:$DISK" --net0 "name=eth0,bridge=$BRIDGE,ip=dhcp" \
  --unprivileged 1 --features nesting=1,keyctl=1 --onboot 1 --password "$ROOTPW" >/dev/null
pct start "$CTID"
note "waiting for its network"
for i in $(seq 1 60); do in_ct 'getent hosts deb.debian.org >/dev/null' 2>/dev/null && break; sleep 2; done
in_ct 'getent hosts deb.debian.org >/dev/null' || die "container $CTID has no internet. Check the bridge ($BRIDGE) and that your network gives out addresses (DHCP)."

# --- 5. Docker -------------------------------------------------------------------------------
bold "5. Installing Docker inside the container (a few minutes)"
in_ct 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get -y -qq upgrade >/dev/null && apt-get -y -qq install curl git openssl nano ca-certificates >/dev/null'
in_ct 'curl -fsSL https://get.docker.com | sh >/dev/null'
if ! in_ct 'docker run --rm hello-world >/dev/null 2>&1'; then
  # newer Docker releases can't start containers inside an LXC that has AppArmor on
  note "Docker needs one more container setting; adding it and restarting the container"
  CONF=/etc/pve/lxc/$CTID.conf
  grep -q '^lxc.apparmor.profile' "$CONF" || {
    echo 'lxc.apparmor.profile: unconfined' >> "$CONF"
    echo 'lxc.mount.entry: /dev/null sys/module/apparmor/parameters/enabled none bind 0 0' >> "$CONF"
  }
  pct reboot "$CTID"
  for i in $(seq 1 60); do in_ct 'docker info >/dev/null 2>&1' 2>/dev/null && break; sleep 2; done
  in_ct 'docker run --rm hello-world >/dev/null' || die "Docker can't run containers here. See: pct exec $CTID -- docker run --rm hello-world"
fi
note "Docker works"

# --- 6. Levelstone ---------------------------------------------------------------------------
bold "6. Downloading Levelstone"
# the whole history, not --depth 1: a partial copy can refuse a later "git pull"
in_ct "git clone -q -b '$BRANCH' '$REPO' /opt/levelstone"
in_ct 'cd /opt/levelstone/app/deploy && chmod +x scripts/*.sh && ./scripts/make-secrets.sh >/dev/null'
SETTINGS=$(mktemp)
{
  echo "APP_URL='$APP_URL'"
  [ -n "$TUNNEL" ] && echo "CLOUDFLARE_TUNNEL_TOKEN='$TUNNEL'"
  [ -n "$EMAIL_FROM" ] && echo "EMAIL_FROM='$EMAIL_FROM'"
  [ -n "$SMTP_URL" ] && echo "SMTP_URL='$SMTP_URL'"
} > "$SETTINGS"
pct push "$CTID" "$SETTINGS" /root/levelstone-settings --perms 600
rm -f "$SETTINGS"
in_ct 'cd /opt/levelstone/app/deploy &&
  while IFS= read -r line; do
    key=${line%%=*}
    grep -v "^$key=" .env > .env.new || true
    printf "%s\n" "$line" >> .env.new
    mv .env.new .env
  done < /root/levelstone-settings
  rm -f /root/levelstone-settings && chmod 600 .env'
note "settings saved"

bold "7. Building and starting Levelstone (3 to 10 minutes the first time)"
if [ -n "$TUNNEL" ]; then
  in_ct 'cd /opt/levelstone/app/deploy && docker compose up -d --build'
else
  in_ct 'cd /opt/levelstone/app/deploy && docker compose up -d --build db app cron backup'
fi
note "waiting for it to answer"
STATE=starting
for i in $(seq 1 90); do
  STATE=$(in_ct "docker inspect -f '{{.State.Health.Status}}' levelstone-app-1 2>/dev/null" || echo starting)
  [ "$STATE" = healthy ] && break
  sleep 4
done

# --- done ----------------------------------------------------------------------------------
IP=$(in_ct "hostname -I | awk '{print \$1}'" || echo "?")
bold "Done"
if [ "$STATE" = healthy ]; then note "Levelstone is running in container $CTID ($IP)."
else note "Levelstone is still starting (or had a problem). See: pct exec $CTID -- bash -c 'cd /opt/levelstone/app/deploy && docker compose logs --tail 50 app'"; fi
note ""
if [ -n "$TUNNEL" ]; then
  note "In Cloudflare, give the tunnel a Public hostname: $(echo "$APP_URL" | sed 's#https://##'),"
  note "service type HTTP, URL app:3000. Then open $APP_URL and sign up."
else
  note "Next: make the Cloudflare tunnel (Public hostname: $(echo "$APP_URL" | sed 's#https://##'), service HTTP, URL app:3000),"
  note "put its token in .env as CLOUDFLARE_TUNNEL_TOKEN, and start the rest:"
  note "  pct enter $CTID"
  note "  cd /opt/levelstone/app/deploy && nano .env && docker compose up -d"
fi
note ""
note "The first account to sign up is the server's owner. Then open Settings → Server setup:"
note "it checks every step and shows what's left."
note ""
note "Container $CTID root password: $ROOTPW  (or just use: pct enter $CTID)"
note "Settings file: /opt/levelstone/app/deploy/.env inside the container."
note "Save DATA_ENCRYPTION_KEY from it in a password manager:"
note "  pct exec $CTID -- grep DATA_ENCRYPTION_KEY /opt/levelstone/app/deploy/.env"
