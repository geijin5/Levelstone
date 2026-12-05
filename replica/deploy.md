# Deploy checklist: Levelstone

Date: 2026-12-05  Commit: 700c291  Go from user: **not asked: the preflight fails** (below)

Nothing has been deployed. No host, domain, database or live key was touched.

## Preflight (all must pass)

- [x] e2e suite green: 311 passed of 311 (7.5m, Playwright on Edge against the production build, 2026-12-05)
- [x] no open S1 or S2 bugs: S1 0 found; S2 6 found, 6 fixed; 2 S4s open (cosmetic), from `bugs.md`
- [x] parity: all must-haves done (46 of 46), feature score 70.5. The deploy gate is must-haves done, and it passes. `parity.md`'s "shippable" verdict also wants 80+, so this is a beta, not a finished product
- [ ] **rebrand sweep clean: fails on the repo, passes on the app**
  - `sweep.py app --config brand.json`: exit 0, clean.
  - `sweep.py . --config brand.json`: exit 1, 556 hits, **all in the planning records at the repo root**: `reviews.csv` 405, `recon.md` 64, `fixes.md` 22, `brand.json` 12, `features.csv` 11, `feedback.md` 10, and the rest in `architecture.md`, `parity.md`, `launch/`, `bugs.md`, `schema.sql` and `themes.json`. The `screens/` folder holds the original's screenshots.
  - These are research that names the original on purpose, and none of them ship: the host builds `app/` only.
  - The pack expects them under a `replica/` folder, which the sweep skips. Here they sit at the repo root, so it reads them.
  - **Fix:** move every record into `replica/`. Two scripts need path updates: the `tokens` npm script reads `../design/`, and `scripts/screens.mjs` writes to `../clone-screens`. Keep the repo private, and set the host's root directory to `app`.
- [x] store listing passes: `listing.py launch/listing.json`: 0 errors, 0 warnings. There's no phone app to ship yet (`launch-plan.md`)
- [x] production build passes: `npm run build` exit 0 (2026-12-05)
- [ ] **privacy policy and terms live, every processor listed: fails.** There's no `/privacy` or `/terms` page.
  - Processors to list: the Postgres host (Supabase), Supabase Storage (attachments), Postmark (email), Stripe (invoice payments), Vercel (hosting and cron), and later the analytics and error tracking you pick.
  - Have a lawyer read both pages; this is a bookkeeping product holding financial records.
- [x] account deletion works: `deleteAccount` is built and tested (`test/auth.test.ts`, including the wrong-password refusal)
- [ ] **favicon, titles, OG image, emails, app icon are yours: partly.**
  - Done: the titles read "… · Levelstone"; the emails use `APP_NAME` and the plum button; the favicon is the placeholder `icon.svg`, ours.
  - **Missing: an OG image**, so a shared link shows no picture. It isn't the original's, but add it with the logo deliverables (`brand.md`).
  - No app icon yet (no app).

Also checked:
- **Cookies:** the only one is the session cookie (`ledger_session`, `httpOnly`, `SameSite=Lax`), which is essential, so no cookie banner is needed. Choosing cookieless analytics keeps it that way. Rename the cookie before launch (`launch-plan.md` blocker 6).
- **Dev pages:** `/dev/outbox` returns 404 in a production build.

### Not in the template, and blocking a paid launch

- **Subscription billing isn't built** (`launch-plan.md` blocker 1). The Stripe step below can't be done until it is. A free beta could go live without it, with no prices shown or a "free during beta" note. That's your call.

## Production (for when the preflight passes; you do the account steps)

- [ ] **Separate production database.** A new Supabase project, never the dev one.
  - Backups on (Database → Backups; daily on paid plans; check it's enabled).
  - Migrations: the app runs them when it opens the database (`openDb` → `migrate`), so they go with the deploy, not by hand.
  - `DATABASE_URL` is the transaction pooler string (port 6543).
- [ ] **Env vars** set in the host for Production, matching `.env.example`:
  - `APP_URL` (the canonical https address), `APP_NAME`;
  - `DATABASE_URL`, `DATABASE_POOL_MAX`;
  - `POSTMARK_SERVER_TOKEN`, `EMAIL_FROM` ("Levelstone <books@your-domain>");
  - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`;
  - `CRON_SECRET`, `DATA_ENCRYPTION_KEY` (a new one, never the dev one);
  - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET` (a private bucket with its file size limit set to 25 MB).
  - Live keys go only here, typed by you.
- [ ] **Stripe live:**
  - recreate the products and prices from `pricing.md` in live mode;
  - add the webhook endpoint `https://<domain>/api/webhooks/stripe` and copy its signing secret into `STRIPE_WEBHOOK_SECRET`;
  - make one real payment on an invoice and refund it.
- [ ] **OAuth:** none used (email and password, plus email links), so there's nothing to register.
- [ ] **Email:** the sending domain verified in Postmark, and the account approved for sending to anyone.

## Host

**Vercel** (`vercel.json` already has the daily `/api/cron/cleanup` job):
- **Root directory:** `app`.
- **Deploys:** `main` deploys to Production; pull requests get preview URLs.
- **Preview environment:** uses its own database, never production's.
- **The repo:** there's no git remote yet. Create a private GitHub repo and push.

## Domain (after you buy it: `levelstone.app` was unregistered on 2026-12-05)

| record | name | value |
| --- | --- | --- |
| A | @ | the apex IP Vercel shows under Project → Settings → Domains |
| CNAME | www | the target Vercel shows there (usually `cname.vercel-dns.com`) |
| TXT | as Vercel asks | its verification value, only if it asks |
| TXT (DKIM) | the selector Postmark gives, e.g. `2026….pm._domainkey` | the key Postmark shows under Sender signatures → DNS settings |
| CNAME (Return-Path) | `pm-bounces` | `pm.mtasv.net` |
| TXT (SPF) | @ | only if Postmark asks; its custom Return-Path covers SPF alignment |
| TXT (DMARC) | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@<your-domain>`. Once a few weeks of reports are clean, move to `p=quarantine` |

- **Canonical host:** the apex (`levelstone.app`), with `www` redirecting to it. Set `APP_URL` to match.
- `.app` domains only load over HTTPS (the TLD is on the HSTS preload list), and Vercel issues the certificate. Check that it shows as valid.

## Watch

- [ ] **Error tracking:** Sentry (or Vercel's), with request bodies and form values scrubbed.
- [ ] **Uptime:** checks every 5 minutes on `/` and `/sign-in`, alerting your phone.
- [ ] **Analytics:** cookieless (Plausible or Umami), plus server-side counts of the five funnel steps (`launch-plan.md`).
- [ ] **The core flow on the live site:** sign up, confirm the email, set up the books, create and send an invoice, record its payment, upload a bank statement, and read the P&L. Do it on desktop, then on your phone.

**The first week, watch:**
- confirmation emails landing in spam (DMARC reports, Postmark bounces);
- the cleanup cron's daily run in Vercel's logs;
- database connections against the pool limit;
- any 5xx in error tracking;
- the funnel step where people stop.

## Mobile

There's no app yet. When there is one (Expo):
1. `eas build`, then `eas submit` to TestFlight and Play internal testing.
2. The Apple ($99 a year) and Google ($25 once) developer accounts are yours to create.
3. Run a beta first, then submit for review with `launch/listing.json`.
