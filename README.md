# Levelstone

Bookkeeping for small businesses: invoices and payments, expenses and bills, bank feeds,
reconciliation, reports and taxes, in a web app you can host yourself on your own server and domain.

- **Self-host it:** Docker Compose with Postgres, nightly backups (optionally copied to a NAS), and a
  Cloudflare Tunnel for your domain, with no ports opened on your router. See [Self-hosting](#self-hosting).
- **Run it locally:** `npm install && npm run dev`. No database server needed. See [Development](#development).

---

## Features

**Sales**
- Invoices, sales receipts, credit memos and refunds, with PDF, email and your logo
- Invoice style: your accent colour, and choose what shows (logo, address, contact details, quantity and rate, terms, a footer)
- Customer payments, deposits and statements
- A customer portal: one private link where a customer sees every invoice (paid, partly paid or not paid), pays online, and downloads receipts and statements
- Receipts that list each invoice's products and services
- Overdue invoice reminders, sent automatically
- Products and services with inventory, low-stock alerts and purchase orders

**Expenses**
- Expenses, bills, bill payments and vendor credits
- Snap a receipt: take a photo on your phone and it's saved as an expense with the photo attached. Optionally, the total, date and vendor are read from the photo (needs an Anthropic API key)
- An email inbox: forward receipts and bills to your own address and they're waiting under Expenses, Inbox
- Mileage log at the IRS standard rate (or your own), and jobs, to see profit by job
- 1099 summary for contractors (tax IDs are encrypted)

**Banking and accounting**
- Bank statement uploads (CSV, OFX, QFX, QBO), and a direct Square feed
- A check that a statement belongs to the account you picked, before it's imported
- Bank rules that categorize transactions automatically
- Reconciliation, chart of accounts, journal entries and transfers
- Recurring transactions
- A month-end close checklist, and closing the books with a password

**Reports and taxes**
- Profit and loss (customizable, with mileage), balance sheet, cash flow, cash-flow forecast (30, 60 or 90 days), receivables and payables aging, general ledger and trial balance, with CSV export
- Sales tax, quarterly estimated tax reminders, and year-end emails with a tax worksheet

**Everything else**
- A Home dashboard: what needs attention, cash for the next 90 days, top customers, and this month against last month
- Several businesses per account, and users with roles (admin, standard, accountant, reports only)
- Audit log of every change
- Stock: barcode labels for a Nelko printer, scanning with a phone's camera, counts per shop, and Square sales taken off automatically
- A weekly summary by email, if you turn it on
- Installs on a phone's home screen
- Card payments on invoices through Stripe Connect (optional)
- Accessible (WCAG 2.1 AA), and works on phones

---

## Self-hosting

**New here? Start with [GUIDE.md](GUIDE.md)**: the complete setup, from installing the server to a month of clean books.

Levelstone runs in Docker on any Linux server. The full step-by-step guide, written for a
**Proxmox** VM or LXC with your own domain through **Cloudflare Tunnel**, is
[app/deploy/SELF-HOSTING.md](app/deploy/SELF-HOSTING.md).

### What runs

| Container | What it does |
|---|---|
| `app` | Levelstone itself, on port 3000 inside Docker only |
| `db` | PostgreSQL 17 |
| `cron` | The daily job: reminders, recurring transactions, low stock, bank syncs, cleanup |
| `backup` | Nightly database and file backups, kept 14 days, and optionally copied to a NAS |
| `tunnel` | Cloudflare Tunnel: `https://books.yourdomain.com` → the app, with no open ports |

### Proxmox: one command

In the Proxmox web UI, open **your node → Shell** and run:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/geijin5/Levelstone/master/app/deploy/proxmox-install.sh)"
```

It runs on the Proxmox host and asks a few questions: the container ID, storage, your web address,
the Cloudflare tunnel token, and email. Then it does the rest:
- switches the host to the free update channel, if it's on the paid one. That stops the `401 Unauthorized` errors.
- creates a Debian container set up for Docker, and installs Docker inside it.
- downloads Levelstone, fills in the settings and passwords, and starts it.

Nothing is installed on the Proxmox host itself. When it's done, open your web address and sign up.

### Quick start (any Linux server)

You need: a Linux server with Docker, a domain on Cloudflare, and an SMTP account to send email.
Don't run these on a Proxmox host itself. Use the one-command installer above, or run them inside a VM or container.

```bash
# 1. Install Docker (Debian or Ubuntu)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER        # then log out and back in

# 2. Get Levelstone
sudo git clone https://github.com/geijin5/Levelstone.git /opt/levelstone
sudo chown -R $USER: /opt/levelstone
cd /opt/levelstone/app/deploy
chmod +x scripts/*.sh

# 3. Settings: makes .env with random passwords and keys, then fill in the rest
./scripts/make-secrets.sh
nano .env

# 4. Start it (the first build takes 3 to 10 minutes)
docker compose up -d --build
```

In `.env`, set at least:
- `APP_URL`: your address, e.g. `https://books.yourdomain.com`.
- `CLOUDFLARE_TUNNEL_TOKEN`: from Cloudflare Zero Trust → Networks → Tunnels. Give the tunnel a public hostname with service `HTTP` and URL `app:3000`.
- `EMAIL_FROM` and `SMTP_URL`, e.g. `smtp://user:password@smtp.provider.com:587`.

Then open your domain, sign up (the first account is the server's owner), and follow
**Settings → Server setup**. That page checks every step live and shows the commands for anything
left to do. **Save `DATA_ENCRYPTION_KEY` from `.env` in a password manager.** Without it, saved
tax IDs can't be read, even from a backup.

The examples here clone into `/opt/levelstone`, so the deploy folder is `/opt/levelstone/app/deploy`.
The guide and the Server setup page say `/opt/levelstone/deploy`, which is where step 3 of the guide
puts it. Use whichever path your copy is at.

### Docker commands

Run these in the deploy folder (`cd /opt/levelstone/app/deploy`):

| Command | What it does |
|---|---|
| `docker compose up -d --build` | Start Levelstone, or rebuild and restart it after an update |
| `docker compose up -d` | Apply changes to `.env` |
| `docker compose ps` | What's running; `app` should say `healthy` |
| `docker compose logs -f app` | Watch the app's log (Ctrl+C to stop) |
| `docker compose logs app \| grep -A20 'EMAIL to'` | Read emails before email is set up, e.g. your sign-up link |
| `docker compose exec cron sh /run-job.sh` | Run the daily job now |
| `docker compose exec backup sh /backup.sh` | Make a backup now |
| `docker compose logs backup` | See what the backups did |
| `./scripts/nas-check.sh` | Connect the NAS, make a backup, and list what's on the NAS |
| `docker compose rm -sf backup && docker volume rm levelstone_nas` | Reset the NAS connection after changing `NAS_` settings |
| `docker compose down` | Stop everything. Your data stays in Docker volumes |
| `docker compose pull db tunnel && docker compose up -d` | Update Postgres (patch releases) and the tunnel |

`https://books.yourdomain.com/api/health` returns `{"ok":true}` when the app and database are up.

### Updating

```bash
cd /opt/levelstone
docker compose -f app/deploy/docker-compose.yml exec backup sh /backup.sh   # a backup first
git pull
cd app/deploy && docker compose up -d --build                             # database updates run at start
```

### Backups and NAS

- **Nightly:** the database and uploaded files go to `app/deploy/backups`, kept 14 days (`BACKUP_KEEP_DAYS`).
- **NAS:** add a NAS and every backup is also copied there, kept 30 days (`NAS_KEEP_DAYS`). Set `COMPOSE_FILE` in `.env` to one of these, fill in the `NAS_` settings, and run `./scripts/nas-check.sh`:
  - `docker-compose.yml:nas-smb.yml`: an SMB share (Synology, QNAP, TrueNAS, Unraid, Windows).
  - `docker-compose.yml:nas-nfs.yml`: an NFS export.
  - `docker-compose.yml:nas-path.yml`: a folder already mounted on the machine (use this in a Proxmox LXC).
- **Restoring** and step-by-step NAS setup: [SELF-HOSTING.md](app/deploy/SELF-HOSTING.md#backups).

### Main settings (`app/deploy/.env`)

| Setting | What it's for |
|---|---|
| `APP_URL` | Your address, used in links in emails |
| `SIGNUPS` | `invite-only` (default): only you and people you invite. `open`: anyone |
| `SIGNUP_ALLOWED_EMAILS` | Extra addresses or `@domain`s that may sign up |
| `SERVER_ADMIN_EMAILS` | Who sees Server setup (default: the first account) |
| `BETA_MAX_COMPANIES` | Total sets of books allowed (`none` = no limit) |
| `POSTGRES_PASSWORD`, `CRON_SECRET`, `DATA_ENCRYPTION_KEY` | Secrets; `make-secrets.sh` fills them |
| `CLOUDFLARE_TUNNEL_TOKEN` | Your Cloudflare Tunnel |
| `EMAIL_FROM`, `SMTP_URL` / `POSTMARK_SERVER_TOKEN` | Sending email |
| `STRIPE_*`, `SQUARE_*` | Optional: card payments on invoices, and a direct Square feed |
| `ANTHROPIC_API_KEY` | Optional: read the total, date and vendor from receipt photos |
| `INBOUND_EMAIL_DOMAIN`, `INBOUND_EMAIL_SECRET` | Optional: receipts by email (Cloudflare Email Routing or Postmark inbound). With Gmail or Google Workspace, set `INBOUND_EMAIL_MAILBOX` instead of the domain |
| `COMPOSE_FILE`, `NAS_*` | Optional: copy backups to a NAS |
| `CRON_SCHEDULE`, `BACKUP_SCHEDULE`, `BACKUP_KEEP_DAYS`, `NAS_KEEP_DAYS` | When jobs run and how long backups are kept |

Every setting is explained in [app/deploy/.env.example](app/deploy/.env.example).

---

## Development

Needs Node.js 20 or newer. No Postgres needed: without `DATABASE_URL`, the app uses an embedded
database (PGlite) in `app/.data`.

```bash
cd app
npm install
npm run dev            # http://localhost:3000
```

Emails aren't sent in development: they're saved, and you can read them at
<http://localhost:3000/dev/outbox>. To start with sample books, run `npm run seed`. It prints the
sign-in details for a demo business with customers, invoices, bills and bank lines.

| Command | What it does |
|---|---|
| `npm run dev` | Development server with hot reload |
| `npm run seed` | Sample business and sign-in |
| `npm run db:reset` | Delete the local database and start fresh |
| `npm test` | Unit and database tests (Vitest) |
| `npm run test:e2e` | Build, then the browser tests (Playwright) |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm run build` / `npm start` | Production build and server |

Settings for development and hosted use are in [app/.env.example](app/.env.example). Copy it to
`app/.env.local` to change any.

### Tech

- **Next.js 16** (App Router, server actions) with React 19 and TypeScript.
- **Tailwind CSS 4**.
- **PostgreSQL** in production and **PGlite** in development. SQL migrations in `app/db/migrations` run automatically at start. Row-level security keeps each business's books separate.
- **Email:** Postmark or any SMTP server (Nodemailer).
- **PDFs:** generated on the server with embedded fonts.
- **Payments and banking:** Stripe Connect and Square, both optional.
- **Tests:** Vitest and Playwright, including WCAG accessibility checks with axe.

### Layout

```
app/                    the application
  src/app/              pages and routes
  src/lib/services/     business logic (invoices, reports, banking, ...)
  db/migrations/        database schema
  test/                 unit and database tests
  e2e/                  browser tests
  deploy/               self-hosting: Docker Compose, NAS options, scripts, guide
  Dockerfile
replica/                design and planning notes, design tokens, screenshots
```
