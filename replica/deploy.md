# Deploy checklist: Levelstone

Date: 2026-12-05  Commit: see the "deploy: …" commit after fc46f4c  Go from user: **free beta first** (2026-12-05); the go to put it live comes after the two items still open below

Nothing has been deployed. No host, domain, database or live key was touched.

## Preflight (all must pass), rerun 2026-12-05

- [x] e2e suite green: **331 passed of 331** (Playwright on Edge against the production build, including the beta-cap and card-payments/bank-connections specs on their own servers), plus 264 of 264 unit tests. Rerun 2026-12-05 after Stripe disputes and failed payouts
- [x] no open S1 or S2 bugs: S1 0; S2 7 found, 7 fixed. BUG-036 (deleted accounts left their files in storage) was found while writing the privacy policy, and fixed in fc46f4c. 2 S4s are open (cosmetic)
- [x] parity: all must-haves done (46 of 46), feature score 71.9 (bank connections and online invoice payment now done). That's why this launches as a beta
- [x] rebrand sweep clean: `sweep.py . --config replica/brand.json` on the **whole repo**: exit 0. The research records now sit in `replica/`, which the sweep skips and the host never builds
- [x] store listing passes: `listing.py replica/launch/listing.json`: 0 errors, 0 warnings (no phone app yet)
- [x] production build passes: `next build`, with `/privacy`, `/terms` and `/opengraph-image` all static
- [ ] **privacy policy and terms live, every processor listed: drafted and in the app, not final.** Two things are left, both yours:
  1. **Set `LEGAL_ENTITY`, `SUPPORT_EMAIL` and `LEGAL_JURISDICTION`** in the host. Until then the pages show a yellow "to fill in" marker in their place.
  2. **Have a lawyer read both pages.** Then set `REVIEWED = true` in `app/src/app/(legal)/legal.tsx`, which removes the "Draft for legal review" banner.

  What the drafts contain:
  - Every statement was checked against the code: what the schema stores, what the cleanup deletes, and what account deletion removes.
  - The processors listed are Vercel, Supabase, Postmark, Stripe (card payments on invoices, into each business's own Stripe account) and Plaid (bank connections, with a link to Plaid's End User Privacy Policy). Updated 2026-12-05 when both were built. The terms now say Levelstone is free, takes no cut of payments, and have sections on card payments and bank connections: the lawyer should read those two closely.
  - Three claims that weren't true yet were reworded to what the app does now: a sessions list, Stripe receiving data, and a one-click export.
- [x] account deletion works, now including uploaded files (BUG-036 test)
- [x] favicon, titles, OG image, emails, app icon are yours:
  - the page titles end in "· Levelstone";
  - the emails take their colours from `BRAND_COLORS`, which a test pins to the tokens;
  - the social image is ours at 1200×630 (`/opengraph-image`, checked by e2e LG-5), a placeholder until the logo is done;
  - no app icon yet (no app).

Also checked:
- **Cookies:** the session cookie is the only one, so no consent banner is needed.
- **Dev pages:** `/dev/outbox` is 404 in production.
- **Sign-up** links to the terms and the privacy policy.

### The free beta (decided 2026-12-05)

- **Nothing is charged.** The landing page, sign-up, FAQ and terms all say so. Before the beta ends, every user gets at least 30 days' email notice and chooses then.
- **Subscription billing** (`launch-plan.md` blocker 1) only has to be built before the beta ends.
- **The app header shows a "Beta" label.** Turn it off with `IN_BETA` in `lib/brand.ts`.
- **The beta takes at most 30 businesses** (built 2026-12-05). Set `BETA_MAX_COMPANIES` in the host to change it: a number, `0` to close it to new books, or `none` for no cap.
  - The database enforces it, inside `create_company`. Two people setting up at once can't both take the last place.
  - While it's full, sign-up says "The beta is full" instead of taking an account. Someone who signed up earlier keeps their account and sees the same note on setup.
  - Deleting a business frees its place.
  - The landing page's button still leads to sign-up, which explains.

## Production (you do the account steps)

- [ ] **Separate production database.** A new Supabase project, never the dev one.
  - Backups on (Database → Backups; daily on paid plans; check it's enabled).
  - Migrations: the app runs them when it opens the database (`openDb` → `migrate`), so they go with the deploy, not by hand.
  - `DATABASE_URL` is the transaction pooler string (port 6543).
- [ ] **Env vars** set in the host for Production, matching `.env.example`:
  - `APP_URL` (the canonical https address), `APP_NAME`;
  - `DATABASE_URL`, `DATABASE_POOL_MAX`;
  - `POSTMARK_SERVER_TOKEN`, `EMAIL_FROM` ("Levelstone <books@your-domain>");
  - `STRIPE_SECRET_KEY` (the Connect platform key), `STRIPE_WEBHOOK_SECRET` (the Connect endpoint's secret);
  - `PLAID_REDIRECT_URI` = `https://<domain>/banking/connections/oauth`, also added in Plaid's dashboard under Allowed redirect URIs;
  - `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV=production` (only once Plaid has approved production access; until then leave them empty and the beta uses statement upload);
  - `CRON_SECRET`, `DATA_ENCRYPTION_KEY` (a new one, never the dev one; it now also encrypts bank access tokens, so losing it means every business reconnects its bank);
  - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET` (a private bucket with its file size limit set to 25 MB);
  - `LEGAL_ENTITY`, `SUPPORT_EMAIL`, `LEGAL_JURISDICTION` (shown on `/privacy` and `/terms`).
  - `BETA_MAX_COMPANIES` (leave unset for 30).
  - Live keys go only here, typed by you.
- [ ] **Stripe live (Connect):**
  - no products or prices: Levelstone is free;
  - activate your platform account and complete the Connect platform profile in live mode;
  - add the webhook endpoint `https://<domain>/api/webhooks/stripe` listening to **events on connected accounts** (`payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed`, `charge.refunded`, `payout.paid`, `payout.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`, `charge.dispute.closed`, `account.updated`) and copy its signing secret into `STRIPE_WEBHOOK_SECRET`;
  - set up card payments for a test business of your own, pay one of its invoices with a real card, check it lands in the books with its fee, refund it in that business's Stripe dashboard and check the Refund appears, then check the next payout arrives as a transfer that matches the bank feed line.
- [ ] **Plaid production:**
  - apply for production access (company profile, security questionnaire) and register for the banks that need OAuth; this can take weeks;
  - connect one real account of your own, check the lines arrive and the webhook reaches `https://<domain>/api/webhooks/plaid`;
  - before real bank data, two-factor sign-in is the gap to close (`backend.md`).
- [ ] **OAuth:** none used (email and password, plus email links), so there's nothing to register.
- [ ] **Email:** the sending domain verified in Postmark, and the account approved for sending to anyone.
- [ ] **Promises the privacy policy makes, set up to match:**
  - database backups expire within 30 days (check Supabase's backup and point-in-time retention);
  - a data processing agreement accepted with each processor: Vercel, Supabase and Postmark each offer one in their dashboard or legal pages; Stripe's and Plaid's terms cover this for their services, so read what you accept when you activate each;
  - the `SUPPORT_EMAIL` inbox is actually read, since the policy promises answers within 30 days.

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
