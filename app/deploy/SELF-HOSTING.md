# Self-hosting Levelstone on Proxmox, with your own domain through Cloudflare

This setup runs five containers in one Proxmox VM (or LXC):

| Container | What it does |
|---|---|
| `app` | Levelstone itself (Next.js), on port 3000 inside Docker only |
| `db` | PostgreSQL 17, data in a Docker volume |
| `cron` | Runs the daily job (reminders, recurring transactions, low stock, bank sync, cleanup) |
| `backup` | Nightly database dump and copy of uploaded files into `deploy/backups` |
| `tunnel` | Cloudflare Tunnel: carries `https://books.yourdomain.com` to the app |

**No ports are opened on your router.** The tunnel makes an outgoing connection to Cloudflare,
and Cloudflare provides the HTTPS certificate.

You need:
- A Proxmox VE server.
- A domain whose DNS is on Cloudflare (a free plan is fine).
- An email account or service that can send mail over SMTP: your own mail host, Google Workspace or Microsoft 365 with an app password, Brevo, Mailgun, Amazon SES, or similar. Postmark also works. Email is required: sign-ups are confirmed by email, and invoices go out by email.

Plan about 30 to 45 minutes.

---

## The quick way: one command on Proxmox

In the Proxmox web UI, open **your node → Shell** and run:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/geijin5/Levelstone/master/app/deploy/proxmox-install.sh)"
```

It asks for the container ID, storage, your web address, the Cloudflare tunnel token and your email
settings. Then it creates the container, installs Docker, and downloads and starts Levelstone. It also
offers to switch the host from the paid update channel to the free one, which fixes `401 Unauthorized`
errors from `enterprise.proxmox.com`. You still create the Cloudflare tunnel yourself (step 4 below)
and add its public hostname. Afterwards, follow **Settings → Server setup** in the app.

The steps below do the same by hand.

**Run the commands in steps 2 to 6 inside the VM or container, never in the Proxmox host's own
shell.** If you see `401 Unauthorized` for `enterprise.proxmox.com`, you're on the host: run
`pct enter <container-id>` first.

## 1. Make the VM in Proxmox

A **VM is recommended**. An LXC also works; see the note at the end of this step.

1. Download a Debian 12 or Ubuntu 24.04 server ISO to your Proxmox storage. Use **local → ISO Images → Download from URL**.
2. Click **Create VM** and use these settings:
   - **OS:** the ISO you downloaded.
   - **System:** defaults. Tick **Qemu Agent**.
   - **Disks:** 32 GB or more (the database, uploads and backups all live here).
   - **CPU:** 2 cores.
   - **Memory:** 4096 MB. Building the app needs about 3 GB; it runs in under 1 GB afterwards.
   - **Network:** default bridge (`vmbr0`).
3. Install the OS. Create a user, and enable the SSH server when the installer offers it.
4. After the first boot, update the system and install the guest agent:
   ```bash
   sudo apt update && sudo apt -y upgrade
   sudo apt -y install qemu-guest-agent curl openssl
   sudo systemctl enable --now qemu-guest-agent
   ```

**Using an LXC instead:**
- Create a Debian 12 container (unprivileged is fine) with the same disk and memory sizes.
- Before starting it, open **Options → Features** and enable **nesting** and **keyctl**. Docker needs both.

## 2. Install Docker

On the VM:
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # then log out and back in
docker compose version          # should print v2.x
```

## 3. Copy Levelstone to the server

On your Windows PC, in PowerShell, from the app folder (`C:\Users\<you>\replica\app`):
```powershell
powershell -ExecutionPolicy Bypass -File deploy\scripts\package.ps1
scp ..\levelstone.tgz <user>@<server-ip>:/tmp/
```

On the server:
```bash
sudo mkdir -p /opt && cd /opt
sudo tar -xzf /tmp/levelstone.tgz        # makes /opt/app
sudo mv app levelstone && sudo chown -R $USER: levelstone
cd /opt/levelstone/deploy
chmod +x scripts/*.sh
```

## 4. Create the Cloudflare Tunnel

1. In the Cloudflare dashboard, go to **Zero Trust → Networks → Tunnels → Create a tunnel**.
2. Choose **Cloudflared** and give the tunnel a name, such as `levelstone`.
3. On the install screen, pick **Docker** and copy the long **token** from the command shown (the text after `--token`). Don't run that command: the `tunnel` container does it for you.
4. Click **Next** and add a **Public hostname**:
   - **Subdomain:** `books` (or whatever you like). **Domain:** your domain.
   - **Service type:** `HTTP`. **URL:** `app:3000`.
5. Save. Cloudflare creates the DNS record for you.

Change these Cloudflare settings for your domain:
- **SSL/TLS → Edge Certificates → Always Use HTTPS:** On.
- **Scrape Shield → Email Address Obfuscation:** Off. It rewrites pages and breaks parts of the app.
- **Speed → Optimization → Rocket Loader:** Off.
- **Security → Bots → Bot Fight Mode:** Off, if you use card payments or email-in. It blocks the webhooks those services send.

## 5. Fill in the settings

On the server:
```bash
cd /opt/levelstone/deploy
./scripts/make-secrets.sh      # makes .env and fills in random passwords and keys
nano .env
```

Set at least these:
- `APP_URL=https://books.yourdomain.com` (the exact address from step 4).
- `CLOUDFLARE_TUNNEL_TOKEN=` the token from step 4.
- `EMAIL_FROM="Your Business Books <books@yourdomain.com>"`
- `SMTP_URL=smtp://username:password@smtp.yourprovider.com:587`
  - Use `smtps://...:465` if your provider uses port 465.
  - URL-encode special characters in the password: `@` becomes `%40`, `:` becomes `%3A`, and `/` becomes `%2F`.
  - Gmail and Microsoft 365 need an *app password*, not your normal password.
  - Your provider's setup guide tells you which SPF and DKIM DNS records to add so mail from `EMAIL_FROM` isn't marked as spam. Add them in Cloudflare DNS.
- `SIGNUPS=invite-only` (the default). Only the first account, which will be yours, and people you invite can sign up.

**Copy `DATA_ENCRYPTION_KEY` somewhere safe**, such as a password manager. It encrypts saved tax IDs. If you lose it, they can't be read, even from a backup.

## 6. Start it

```bash
cd /opt/levelstone/deploy
docker compose up -d --build     # the first build takes 3 to 10 minutes
docker compose ps                # app should become "healthy"
docker compose logs -f app       # Ctrl+C to stop watching
```

Open `https://books.yourdomain.com`, click **Sign up**, confirm the email, and set up your books.

**Then follow the checklist in the app.** As the server's owner, your Home page shows *Finish setting up
your server*, and **Settings → Server setup** lists every step with a live check: web address, Cloudflare
and HTTPS, email (with a *Send a test email* button), encryption key, the daily job, backups, copying
backups off the server, and who can sign up, plus the optional extras. Each step shows the exact
commands to copy. It stays on Home until everything needed is done, or until you hide it.

**No email set up yet?** Emails are written to the server's log instead, so you can still confirm your
account: `docker compose logs app | grep -A20 'EMAIL to'` and open the link in it.
That first account is the owner. Add other people from **Settings → Users**. With
`SIGNUPS=invite-only`, an invitation is the only way for anyone else to get in.

## 7. Optional extras

- **Card payments on invoices (Stripe):**
  - Set `STRIPE_SECRET_KEY` in `.env`.
  - In Stripe, add a webhook to `https://books.yourdomain.com/api/webhooks/stripe` and copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
- **Square:**
  - At [developer.squareup.com](https://developer.squareup.com/apps), create an application. Under **OAuth** (Production), set the **Redirect URL** to `https://books.yourdomain.com/api/square/callback`.
  - Copy its **Application ID** and **Application secret** into `SQUARE_APPLICATION_ID` and `SQUARE_APPLICATION_SECRET`.
  - Then, in Levelstone, go to **Banking → Square connection → Connect Square** and sign in on Square's page. Sales, fees, refunds and payouts come in to review, and update every day or when you press **Refresh**.
- **Email in (Expenses → Inbox):** forward receipts to a private address and they wait there to be added. Check that `INBOUND_EMAIL_SECRET` is filled in in `.env`, then use one of these:
  - **Gmail or Google Workspace (no DNS changes):**
    1. Set `INBOUND_EMAIL_MAILBOX=you@yourdomain.com` in `.env`, with the Google address that should receive receipts, and run `docker compose up -d`. **Expenses → Inbox** then shows your bills address, like `you+b1a2c3@yourdomain.com`. Mail sent to it arrives in that mailbox.
    2. Signed in to Google as that address, make a project at [script.google.com](https://script.google.com), replace its code with `deploy/google/receipts.gs`, and change the two lines at the top to yours.
    3. In **Project Settings → Script properties**, add `INBOUND_EMAIL_SECRET` with the value from `.env`.
    4. Choose `setup` at the top of the editor, press **Run**, and allow access. It then checks for new receipts every five minutes. Google emails you if a run fails.
  - **Cloudflare (free, only if your domain has no other email):** set `INBOUND_EMAIL_DOMAIN=in.yourdomain.com` in `.env`. Cloudflare won't set this up while your main domain's mail goes to Google, Microsoft or anyone else. Don't delete those MX records: they deliver your normal email.
    1. In **Workers & Pages**, create a Worker, replace its code with `deploy/cloudflare/email-worker.js`, and change the address at the top to yours.
    2. In the Worker's **Settings → Variables and Secrets**, add a secret named `INBOUND_EMAIL_SECRET` with the value from `.env`.
    3. In **Compute → Email Service → Email Routing**, choose your domain, then **Settings → Subdomains**, and add `in.yourdomain.com`.
    4. Under **Routing Rules**, add a rule for your bills address (it's in **Expenses → Inbox**) with the action **Send to a Worker**. A catch-all rule doesn't work on a subdomain, so each set of books needs its own rule.
  - **Postmark (a plan with inbound email):** set `INBOUND_EMAIL_DOMAIN=in.yourdomain.com` in `.env`, point the MX record of `in.yourdomain.com` at `inbound.postmarkapp.com`, and set the webhook to `https://inbound:<INBOUND_EMAIL_SECRET>@books.yourdomain.com/api/webhooks/inbound-email`.
- **Reaching it on your own network** without Cloudflare: uncomment the `ports` lines under `app` in `docker-compose.yml`. Signing in still needs HTTPS, so use the domain for that.

After changing `.env`, run `docker compose up -d` to apply it.

## Backups

- **Nightly, automatic:** the `backup` container writes these files to `/opt/levelstone/deploy/backups`:
  - `levelstone-db-<date>.dump`: the whole database.
  - `levelstone-files-<date>.tar.gz`: receipts, logos and attachments.

  It keeps 14 days of backups (`BACKUP_KEEP_DAYS`).
- **Off the server:** connect a NAS (next section) and each night's backup is copied there automatically. Or use Proxmox Backup Server.
- **Whole VM:** in Proxmox, go to **Datacenter → Backup → Add** and schedule a nightly backup of the VM. This saves everything at once.
- **Back up now:**
  ```bash
  docker compose exec backup sh /backup.sh
  ```

**Restoring** (onto a fresh install, or to roll back):
```bash
cd /opt/levelstone/deploy
docker compose stop app cron
docker compose exec -T db dropdb -U levelstone --if-exists levelstone
docker compose exec -T db createdb -U levelstone levelstone
docker compose exec -T db pg_restore -U levelstone -d levelstone --no-owner < backups/levelstone-db-YYYYMMDD-HHMM.dump
docker run --rm -v levelstone_files:/data -v "$PWD/backups":/b alpine \
  sh -c "rm -rf /data/* && tar -xzf /b/levelstone-files-YYYYMMDD-HHMM.tar.gz -C /data && chown -R 1001:1001 /data"
docker compose up -d
```
Use the same `.env` you had before, especially `DATA_ENCRYPTION_KEY`.

**Restoring from the NAS** (if the server's own copies are gone): first copy the two files back, then restore as above.
```bash
docker compose exec backup ls /nas/levelstone
docker compose exec backup cp /nas/levelstone/levelstone-db-YYYYMMDD-HHMM.dump /nas/levelstone/levelstone-files-YYYYMMDD-HHMM.tar.gz /backups/
```

## Connect a NAS

With a NAS connected, every nightly backup is also copied to it, into a `levelstone` folder:
- The server keeps its own copies for `BACKUP_KEEP_DAYS` (14 days), for quick restores.
- The NAS keeps its copies for `NAS_KEEP_DAYS` (30 days). If the server's disk dies, your books are still safe.

**Settings → Server setup** in the app shows whether the last backup reached the NAS, and warns if it didn't.

### 1. On the NAS

- Make a shared folder for backups, e.g. `backups`.
- Make a NAS user that can read and write it, e.g. `levelstone`. Don't use a comma in its password.
- Give the NAS a fixed IP address (a DHCP reservation on your router works). Note the address.
- **Synology:** Control Panel → Shared Folder → Create, then Control Panel → User → Create, with Read/Write on the folder. SMB is on by default.
- **TrueNAS:** Datasets → Add Dataset, then Shares → SMB → Add, and Credentials → Users → Add.
- **NFS instead of SMB:** enable NFS, and add an NFS rule for the folder that allows this server's IP address with read/write.

### 2. Pick how the server connects

Edit the settings (`cd /opt/levelstone/deploy && nano .env`) and fill in **one** of these:

**SMB** (most NASes, and Windows shares):
```ini
COMPOSE_FILE=docker-compose.yml:nas-smb.yml
NAS_ADDRESS=192.168.1.20
NAS_SHARE=backups/levelstone
NAS_USER=levelstone
NAS_PASSWORD=the-nas-password
```
`NAS_SHARE` is the share's name, then optionally a folder inside it. If the NAS is old and refuses to connect, try `NAS_SMB_VERSION=2.1`.

**NFS:**
```ini
COMPOSE_FILE=docker-compose.yml:nas-nfs.yml
NAS_ADDRESS=192.168.1.20
NAS_SHARE=/volume1/backups
```
`NAS_SHARE` is the export path the NAS shows for the folder.

**A folder that's already mounted.** Use this in a Proxmox **LXC**, which can't mount network shares itself:
1. On the Proxmox host, add the NAS under **Datacenter → Storage → Add → SMB/CIFS** (or NFS). It appears at `/mnt/pve/<storage-name>`.
2. Pass that folder into the LXC from the Proxmox host's shell:
   ```bash
   pct set <ct-id> -mp0 /mnt/pve/<storage-name>,mp=/mnt/nas
   ```
3. Restart the LXC, then in `.env`:
   ```ini
   COMPOSE_FILE=docker-compose.yml:nas-path.yml
   NAS_PATH=/mnt/nas
   ```
   For an unprivileged LXC, the folder must be writable by the container's root user: on the host that's uid 100000. Give that user write access on the NAS share, or set the share's permissions to allow it.

### 3. Connect and test

```bash
cd /opt/levelstone/deploy
./scripts/nas-check.sh
```
This connects to the NAS, makes a backup, and lists what's on the NAS. If it works, it's done: from now on, every nightly backup goes to the NAS too.

**If it doesn't work:**
- `Couldn't start the backup service`: Docker couldn't mount the share. Check `NAS_ADDRESS` (an IP address, not a name), the share name, the user and password. `docker compose logs backup` shows the reason.
- Changed a `NAS_` setting after a failed try? Docker keeps the old connection settings. Remove them and try again:
  ```bash
  docker compose rm -sf backup && docker volume rm levelstone_nas && ./scripts/nas-check.sh
  ```
- `NAS copy FAILED`: the share mounted but isn't writable. Give the NAS user write permission on the folder.
- **NFS:** make sure the NAS allows this server's IP address. On a VM, `sudo apt install nfs-common` can help.
- If the NAS is off when a backup runs, the server still keeps its own copy, and the app warns you until the NAS copy works again.
- If the server restarts while the NAS is off, the backup service can't start, so no backups are made at all. Once the NAS is back, run `docker compose up -d`. The app's backup step warns you if a night is missed.

## Updating Levelstone

Package and copy the new version as in step 3, then on the server:
```bash
cd /opt && tar -xzf /tmp/levelstone.tgz && cp -a app/. levelstone/ && rm -rf app   # your .env and backups aren't in the package, so they're kept
cd /opt/levelstone/deploy
docker compose exec backup sh /backup.sh     # a backup first, just in case
docker compose up -d --build                 # database changes apply automatically at start
docker compose pull db tunnel && docker compose up -d   # newer Postgres patch and tunnel
```

## Troubleshooting

- **Cloudflare shows "Bad gateway" (502):** the app isn't up yet, or it crashed. Run `docker compose ps` and `docker compose logs app`.
- **Cloudflare error 1033:** the tunnel isn't connected. Check `docker compose logs tunnel` and the token in `.env`.
- **The sign-up confirmation email never arrives:** run `docker compose logs app | grep -i email`. Common causes are a wrong `SMTP_URL`, an unencoded password, or a missing app password. Also check your spam folder and the SPF/DKIM records.
- **"New accounts on this server are by invitation":** that's `SIGNUPS=invite-only` working. Invite the person from **Settings → Users** first, or add them to `SIGNUP_ALLOWED_EMAILS`.
- **Is the daily job running?** Run `docker compose logs cron`. It runs at 09:17 UTC (`CRON_SCHEDULE`).
- **Saving a form says "Invalid Server Actions request", or nothing happens:** in the tunnel's Public hostname, open **Additional application settings → HTTP Settings** and set **HTTP Host Header** to your domain, e.g. `books.yourdomain.com`.
- **Health check:** `https://books.yourdomain.com/api/health` returns `{"ok":true}` when the app and the database are both up.
