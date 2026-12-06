# Backend

State of the backend for Levelstone. Updated 2026-12-05 by /replica-backend (card payments through Stripe Connect, bank connections through Plaid; the app is free).

## What runs where

| piece | how | where in code |
| --- | --- | --- |
| database | Postgres. PGlite (Postgres 16 in WASM) locally and in tests; any hosted Postgres 15+ (Supabase or Neon) when `DATABASE_URL` is set. Same migrations on both. | `app/src/lib/db/core.ts`, `app/db/migrations/` |
| migrations | `0000_auth.sql` (accounts, sessions, tokens, rate limits, email log), `0001_init.sql` (the books, RLS, ledger triggers), `0002_grants.sql` (what the `authenticated` role may touch). Each file runs in one transaction and is recorded in `_migrations`; the app applies pending ones on start, `npm run seed` does too. | `migrate()` in `core.ts` |
| access rules | Postgres row level security on every company table. Every user request runs through `userDb()`: `role authenticated` + `app.user_id`, set `local` to one DB transaction. The owner connection (bypasses RLS) is used only by auth, webhooks, cron, migrations and the seed. | `userDb()`, `app/src/lib/context.ts` |
| auth | Our own, in Postgres (decided 2026-12-02 instead of Supabase Auth: no Docker here, and it runs and is tested locally). Email + password, email verification, magic link, password reset, change password, sign out, sign out everywhere, account deletion. | `app/src/lib/auth/` |
| sessions | Random 256-bit token in an http-only, SameSite=Lax cookie (Secure in production), 30 days. The table stores only its sha256. | `service.ts`, `session.ts` |
| roles | admin, standard, accountant, reports_only, time_only. RLS enforces them; `can(role, action)` mirrors the policies for the UI and server actions, and a test checks the two agree. | `permissions.ts`, `test/rls.test.ts` |
| email | Postmark's email API when `POSTMARK_SERVER_TOKEN` is set. Otherwise a dev outbox (`.data/outbox`, browse at `/dev/outbox`). In a production build with no token, sending fails loudly instead of silently dropping mail. 3 attempts with backoff; every send logged in `app_auth.system_emails` (never the body, which holds one-time links); `failed` rows are the dead-letter list. | `app/src/lib/email/` |
| card payments | **Stripe Connect.** Each business connects its own Stripe account (full Stripe dashboard, the business pays Stripe's fees, Stripe carries losses: what Stripe used to call Standard). Settings → Card payments creates the account once (idempotency key per company) and sends an admin to Stripe's hosted onboarding; `payment_accounts` (server-written, members read) keeps its id, `charges_enabled`, `payouts_enabled` and the admin's Pay-button switch. The customer's invoice page shows **Pay $X** when the account can take charges; it opens **Stripe Checkout** on that account for the open balance read from the database (no card form here, no platform fee). | `app/src/lib/payments/connect.ts`, `app/src/app/(app)/settings/payments/`, `app/src/app/pay/[token]/` |
| payment webhook | `POST /api/webhooks/stripe`, a Connect endpoint: verifies the signature, dedupes by event id in `webhook_events`, handles the event in the same DB transaction that marks it processed. **Only events from the Stripe account on file for that company count** (metadata alone could be forged by another connected account). `payment_intent.succeeded` records a payment into "Card processor clearing" applied to the invoice, then asks Stripe for the charge's balance transaction and books the fee (a journal entry, fee account up, clearing down); `charge.refunded` books what's newly refunded as a Refund (A/R up, clearing down), using up any overpaid credit first and then opening the invoice again; `charge.dispute.*` books each of the dispute's balance transactions once (money taken: a Refund marked as a dispute that opens the invoice again; money returned after a win: a payment applied to the invoice; the dispute fee and any fee returned: journal entries against the fee account), and Settings lists disputes with their respond-by date; `payout.failed` moves what the payout's transfer moved back from the bank to clearing (or, if it failed before being paid, notes what it held), and the next payout counts it through its `payout_failure` line; `payout.paid` lists the payout's balance transactions and moves the part from invoices paid here from clearing to the payout bank account as a transfer (anything else is counted and left to file by hand); `processing`/`payment_failed` update `online_payments`; `account.updated` keeps the account's status. Payments with a refund against them can't be voided or edited; Refunds can't be voided (they mirror Stripe). Settings → Card payments picks the payout bank account and the fee expense, and lists the latest payouts. | `app/src/lib/payments/money-flow.ts` Errors roll back, are stored, and return 500 so Stripe retries. | `app/src/lib/payments/stripe-webhook.ts` |
| bank connections | **Plaid**, REST with the operator's keys, Transactions only (read-only). Banking → Bank connections opens Plaid Link (its script from Plaid's CDN, loaded on click); the person maps each Plaid account to a new or existing bank/card account and picks a start date. The public token is exchanged on the server; the access token is AES-256-GCM encrypted (`DATA_ENCRYPTION_KEY`) in `bank_connection_secrets`, which nobody signed in can read. `/transactions/sync` from the saved cursor: posted lines only (pending waits), modified/removed lines change only while under review, balances updated, cursor saved last, one sync per connection at a time (`for update skip locked`), restart on mid-pagination changes. New lines get the same suggestions and rules as uploads. | `app/src/lib/banking/plaid.ts`, `app/src/lib/services/bank-connections.ts`, `app/src/app/(app)/banking/connections/` |
| bank webhook | `POST /api/webhooks/plaid`: verifies Plaid's ES256 JWT (key fetched by `kid` and cached, body SHA-256 must match, at most 5 minutes old), records it, answers at once and syncs after the response (`after()`). `ITEM/ERROR` login codes and `PENDING_EXPIRATION`/`PENDING_DISCONNECT` mark the connection "needs you to sign in" (Banking shows a banner; reconnect uses Link's update mode); revoked access marks it cut off. | `app/src/app/api/webhooks/plaid/route.ts` |
| jobs | Daily cleanup cron (`/api/cron/cleanup`, `vercel.json`, Bearer `CRON_SECRET`): expired sessions and links, old rate-limit windows, processed webhook events older than 90 days, and a fallback sync of any working bank connection not synced in 12 hours. Inngest is not wired yet; it arrives with the first job that needs retries across requests (invoice email send in M3, then reminders and recurring in M7). | `app/src/app/api/cron/cleanup/route.ts` |

### No subscription billing, on purpose

The skill's Stripe Checkout + Customer Portal + subscription webhooks (`checkout.session.completed`,
`customer.subscription.*`, `invoice.payment_failed`) are for charging users of the app. **Levelstone is
completely free (decided 2026-12-05)**, so nobody subscribes. Stripe here runs the other direction:
each business's customers paying that business's invoices, into the business's own Stripe account,
with no fee added by Levelstone.

## What you need to do

Nothing here is needed to keep building locally. Do these when you want real email, real payments
or a hosted database. Create every account yourself and paste the keys into `app/.env.local`
(template: `app/.env.example`). Claude never creates accounts or handles live keys.

1. **Database.** Create a Supabase project (or Neon). Copy the transaction-pooler connection string
   into `DATABASE_URL`. Then `npm run dev` applies the migrations. Turn on backups: Supabase daily
   backups are on for paid plans; point-in-time recovery is a paid add-on and the architecture asks
   for it, since these are your books. Neon keeps history by plan. Check it's on before you put real
   books in.
2. **Email.** Create a Postmark account and a server. Verify your sending domain (DKIM and
   Return-Path DNS records). New Postmark accounts must be approved before they can send to
   addresses outside your own domain, so request approval early. Set `POSTMARK_SERVER_TOKEN` and
   `EMAIL_FROM`.
3. **Stripe Connect (test mode).** Create your Stripe account, stay in test mode, and turn on
   Connect as a platform (Dashboard → Connect → Get started) where businesses get their own full
   Stripe dashboard. Fill in the platform profile Stripe asks for. Put `sk_test_...` in
   `STRIPE_SECRET_KEY`. For local webhooks:
   `stripe listen --forward-connect-to localhost:3000/api/webhooks/stripe` and put the printed
   `whsec_...` in `STRIPE_WEBHOOK_SECRET`. To try it: Settings → Card payments → Set up with Stripe
   (test onboarding accepts Stripe's test data), send yourself an invoice, open its link, Pay with
   `4242 4242 4242 4242`, then check the invoice is paid and Card processor clearing went up. Live
   keys and the production webhook (listening to "events on connected accounts") only at /replica-deploy.
4. **Plaid (sandbox).** Create a Plaid account, copy the sandbox client id and secret into
   `PLAID_CLIENT_ID` and `PLAID_SECRET`, keep `PLAID_ENV=sandbox`. Banking → Bank connections →
   Connect a bank; in Link pick any bank and sign in with `user_good` / `pass_good`. Locally Plaid
   can't reach your webhook, so press Refresh after a minute. For banks that sign people in on their
   own site (common on phone browsers), set `PLAID_REDIRECT_URI` to `<APP_URL>/banking/connections/oauth`
   and add that address under Allowed redirect URIs in Plaid's dashboard; in sandbox, try it with
   "Platypus OAuth Bank". **For real banks, apply for production
   access early:** Plaid reviews the application (your company profile and security questionnaire),
   and many large US banks (Chase, Bank of America, Wells Fargo and others) need their own OAuth
   registration on top, which can take weeks. Plaid charges per connected bank login; check its
   pricing against how many businesses you'll let in.
5. **APP_URL and CRON_SECRET** in production (links in emails are built from `APP_URL`, never
   from the request's Host header).

## Integrations

| integration | official API | scopes / access | review before launch | limits worth knowing | status |
| --- | --- | --- | --- | --- | --- |
| Postmark | Email API (`POST /email`), webhooks for delivery/bounce/inbound | server token for one server; no account-level token in the app | account approval before sending outside your domain | message size 10 MB incl. attachments; bounces and spam complaints affect sending reputation | account email built; invoice email M3 |
| Stripe | Connect (accounts, account links), Checkout Sessions on the connected account, Connect webhooks | the platform secret key; a restricted key needs Connect write (accounts, account links) and Checkout Sessions write | your platform profile and activation before live mode; each business is verified by Stripe in its own onboarding | API rate limits per account; webhooks are retried for up to 3 days | **built** 2026-12-05, unit tests with a fake Stripe, e2e OM-1 to OM-3 |
| Plaid | Link, `/item/public_token/exchange`, `/accounts/get`, `/transactions/sync`, `/item/remove`, `/webhook_verification_key/get`, webhooks | Transactions product only; read-only | **production access needs an application and review; many large US banks also need OAuth registration, which takes weeks. Start this early.** | per-item and per-client rate limits; billed per connected item | **built** 2026-12-05, unit tests with a fake Plaid, e2e OM-4, OM-5 |
| Anthropic | Messages API with vision for receipt OCR | API key from your console | none | per-key rate limits by tier | M7 |
| Inngest | event + cron functions | signing key | none | step and concurrency limits by plan | not wired yet |
| Sentry | error reporting | DSN | none | event quota by plan | not wired yet (deploy) |
| Google / Apple sign-in | OAuth 2.0 / Sign in with Apple, your own client ids | `openid email` only | Google: consent-screen verification only needed for sensitive scopes, not for `openid email` | n/a | **not built** (see gaps) |

## Security checklist

- [x] secrets only in env vars; `.env*` ignored except `.env.example` (names only, no values); a scan of the client bundle finds no secret names or auth tables
- [x] input validated on the server: zod in every service and auth function; server actions never trust client-computed totals (amounts are re-derived from qty × rate)
- [x] authorisation on every read and write: RLS on every company table, every user query runs as `authenticated`; `test/rls.test.ts` signs in a second user who reads zero rows from all company tables and can't write into the first user's company even with its id; each of the 5 roles is checked against `can()`
- [x] users can't read the auth tables, `webhook_events`, `company_secrets` or `_migrations` (tested: permission denied), and can't forge or delete audit history
- [x] rate limits on sign in (10 per email and 30 per IP per 15 min), sign up (10 per IP per hour), anything that sends email (5 per address and 20 per IP per hour), and password re-checks (10 per user per 15 min); stored in Postgres, so they hold across serverless instances
- [x] webhooks verify signatures (Stripe; tampered body and wrong secret rejected in tests) and are idempotent by event id
- [x] no account probing: sign up, magic link and reset always answer "check your email"; sign-in failures are one message; unknown emails cost the same scrypt work
- [x] passwords: scrypt (N=2^15, r=8), salted, min 10 characters; reset and change sign out other sessions and send a notice
- [x] one-time links: 256-bit, stored hashed, single use (one atomic UPDATE), 15 min / 30 min / 24 h; confirming is a POST from a page, so email link scanners can't use them up; those pages send `Referrer-Policy: no-referrer` and `Cache-Control: no-store`
- [x] account deletion actually deletes: the login, sessions, links, and any company only that user belongs to (every row, through closed periods and reconciled transactions); refuses if they're the last admin of shared books (tested)
- [x] security headers: no framing (`frame-ancestors 'none'`, `X-Frame-Options`), `nosniff`, referrer policy, permissions policy, no `X-Powered-By`
- [x] CSRF: server actions check the Origin header (built into Next.js); the session cookie is SameSite=Lax; webhooks and cron don't use cookies
- [x] uploads (size and type limits, private bucket, signed URLs): 25 MB cap and type checked by bytes in the browser and again after the bytes land; private Supabase Storage bucket; the browser sends bytes to a one-time signed upload URL, never through the app, so Vercel's 4.5 MB request limit doesn't apply. Downloads go through the app (permission checked) with `Content-Disposition: attachment` and `nosniff`. **You set up:** in the bucket's settings, a file size limit of 25 MB; the bucket's CORS must allow PUT from your app's domain (Supabase allows it by default)
- [x] no user data in URLs or logs: URLs carry ids and one-time tokens, never emails; the email log stores no bodies; server logs carry error messages and event ids only. The dev outbox prints to the console in development only
- [x] dependencies audited: `npm audit` 0 vulnerabilities (2026-12-02)
- [x] privacy policy lists every processor: Vercel, Supabase, Postmark, Stripe (card payments), Plaid (bank connections, with a link to its End User Privacy Policy). Draft, waiting on a lawyer
- [x] bank access tokens encrypted at rest in a table with RLS on and no policies, and no grants to `authenticated` (tested: permission denied); people signed in can read a connection's status but not create or change one
- [x] Plaid webhooks verified (ES256, body hash, 5-minute window; a changed body, an old token, `alg: none` and a forged signature are all rejected in tests)
- [x] Stripe payments only count when they come from the business's own connected account (tested with a forged event from another account and one from the platform)
- [x] card amounts come from the database, never the browser; Checkout is Stripe's page, so no card data touches this app
- [x] account deletion removes the business's bank connections at Plaid too (tested)

## Gaps, in the order I'd close them

1. **Two-factor sign-in (TOTP).** The architecture asked for it before bank connections. They're built now, read-only, with tokens encrypted; anyone who gets into an account can see its bank lines, so build 2FA before the beta takes real bank connections.
1b. ~~Plaid OAuth redirect page~~ built 2026-12-05 (`/banking/connections/oauth`, needs `PLAID_REDIRECT_URI` registered with Plaid).
1c. ~~Stripe refunds, payouts and fees~~ built 2026-12-05. Disputes and failed payouts built 2026-12-05 too (migration 0010). Still by hand: responding to a dispute (that's in Stripe's dashboard). Writing off after a lost dispute is one button (invoice page or Settings → Card payments): a credit memo against Bad debts (made if missing), applied to the invoice, refused while the dispute is open, once per dispute unless the write-off is voided; the credit memo editor refuses it (`app/src/lib/payments/dispute-write-off.ts`).
2. **Sign in with Google / Apple.** Not built. Needs your own Google Cloud OAuth client (and an Apple developer account for Apple). Apple requires Sign in with Apple in the iOS app if any other social login is offered there.
3. **Invitations and the members screen (S45).** Roles exist and are enforced; there's no UI to invite someone yet (M7).
4. **Inngest** for invoice email (M3) and the scheduled jobs (M7).
5. ~~Permissions-Policy `payment=()`~~ not needed: Checkout runs on Stripe's own page, where wallets work. The CSP's `form-action` allows checkout.stripe.com and connect.stripe.com for the redirects.
6. **Sentry** at deploy.

## Commands

```bash
cd app
npm run dev                 # PGlite in .data/pglite unless DATABASE_URL is set
npm run db:reset && SEED_PASSWORD=pick-one npm run seed   # sample books + a demo login
npm test                    # 266 unit and integration tests (ledger, RLS, auth, Stripe Connect, Plaid, validators)
npm run test:e2e            # 67 Playwright cases per flow, axe on every screen (see replica/test-plan.md)
npm run build && npm run e2e   # browser run: sign up → books → second user → reset → delete
```
