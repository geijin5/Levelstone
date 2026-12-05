# Architecture: Ledger (working name). A rebuild of QuickBooks Online's core bookkeeping features

Reads: `recon.md` (S01-S61, F01-F20) and `features.csv` (46 must / 31 should / 16 could / 12 skip).
For: one business, a handful of users (owner, staff, outside accountant). No resale, no plan tiers.
Date: 2026-12-02

## Stack

| layer | choice | why |
| --- | --- | --- |
| web | Next.js (App Router) + TypeScript | server actions for the web forms and route handlers for the mobile API share one service layer |
| styling | Tailwind + tokens from /replica-design | dense forms and tables are quick to build with utilities |
| tables/forms | TanStack Table, react-hook-form + zod | the invoice line grid and the bank feed table are most of the UI. The zod schemas are reused for API input |
| mobile (phase 3) | Expo (React Native) | one TypeScript codebase. Camera, background location and secure storage are first-party modules |
| database | Postgres on Supabase (Pro, point-in-time recovery on) | the ledger needs real transactions, constraint triggers and RLS. PITR because these are your books |
| ORM | Drizzle | SQL-shaped, so the reports stay readable SQL. Migrations come from `schema.sql` |
| auth | Own auth in Postgres (`app_auth` schema): email + password with verification, magic link, reset; TOTP 2FA still to come | Changed 2026-12-02 from Supabase Auth: no Docker on the dev machine, and this runs and is tested locally while working unchanged on Supabase or Neon Postgres. RLS reads `app_auth.uid()`. See backend.md |
| money in | Stripe (Payment Element on the invoice page, ACH + card) | official API, replaces QuickBooks Payments. Fees and payouts come back by webhook |
| bank feeds (phase 2) | Plaid Transactions (`/transactions/sync`) | a licensed aggregator under your own contract. CSV/OFX import is the phase-1 source and stays as a fallback |
| email | Postmark (transactional + inbound) | invoice emails have to land. Inbound parsing gives the receipt forwarding address (S09) |
| PDF | @react-pdf/renderer, server-side | invoices, estimates, statements and report exports without a headless browser |
| receipt OCR (phase 2) | Claude API (`claude-sonnet-5-5`, vision, structured output) | extracts vendor/date/total/tax as JSON. You pay per receipt, with no extra vendor |
| jobs | Inngest | event-driven (webhook → sync → rules) plus cron, with retries and idempotency keys built in |
| files | Supabase Storage (private bucket, signed URLs) | same RLS model as the data. 25 MB cap per file |
| search | Postgres `pg_trgm` | contacts, doc numbers and bank descriptions. Small-business volume doesn't need a search service |
| hosting | Vercel (web + API), Supabase (DB, storage, auth), Inngest Cloud | all managed, with free or cheap tiers at one company |
| monitoring | Sentry + Supabase logs | ledger errors must page you, not sit silently in a log |

One database, one deployable. No microservices.

## How data access works (read this before writing a query)

- **Access rule: Postgres RLS.** Every company-owned table has `company_id` plus two policies, generated in `schema.sql`:
  - read: any active member;
  - write: `admin`, `standard`, `accountant`. `reports_only` only reads. `time_only` writes only `time_activities`. Members, invitations and company settings are admin-only.
- **Queries through RLS.** The app connects as the database owner, which would bypass RLS. So every user request goes through `userDb(base, userId)` (`src/lib/db/core.ts`): each statement or transaction runs with `set_config('role','authenticated',true)` and `set_config('app.user_id', <session user>, true)`. There is no other query path for screens and actions. The owner connection is used only by auth, webhooks, cron, migrations and the seed. (Built with plain SQL over PGlite / node-postgres rather than Drizzle: the reports are SQL anyway.)
- **Posting lives in TypeScript; invariants live in the database.** `ledger/post.ts` turns a validated transaction into ledger entries (rules below), in the same DB transaction as the header and lines. The database refuses anything that breaks the books, whatever the app does (tested in PGlite, see below):
  1. a deferred constraint trigger rejects any transaction whose entries don't sum to zero;
  2. a trigger rejects any ledger write dated on or before `closing_date` unless the server has verified the closing password and set `app.closing_override` for that DB transaction;
  3. a trigger rejects changing the date, amount or account of a reconciled transaction, or voiding or deleting it, unless the user confirmed the warning (`app.allow_reconciled_edit`);
  4. an audit trigger writes every insert, update and delete on money-bearing tables to `audit_events`, flagged when a closing override was used.
- **Edits re-post.** Saving an edited transaction deletes its ledger entries and inserts the new ones. Cleared/reconciled state lives in `cleared_items` keyed on (transaction, account), so re-posting doesn't lose it. `transactions.version` gives optimistic locking (the API takes `If-Match`).
- **No cached balances.** Account balances, open balances on the bank cards and report totals are all `sum()` over `ledger_entries` with the `(company_id, account_id, txn_date)` index. The one exception is `transactions.balance_cents` (the open amount on invoices and bills). It is recomputed from `transaction_links` inside every posting that touches a link.

### Posting rules (`ledger/post.ts`)

| txn_type | debit | credit | notes |
| --- | --- | --- | --- |
| invoice | A/R (total) | income per line (item's income account); sales tax payable per agency | discount: debit Sales Discounts. Inventory items (phase 3): also debit COGS and credit Inventory Asset at FIFO cost |
| sales_receipt | deposit-to account (bank or Undeposited Funds) | income per line; tax payable | |
| payment | deposit-to account (UF or bank) | A/R | `transaction_links` payment_application per invoice; the unapplied remainder stays as a credit on the payment's balance |
| credit_memo | income per line; tax payable | A/R | applied later via a credit_application link |
| refund_receipt | income per line; tax payable | refund-from bank account | |
| deposit | bank | Undeposited Funds per linked payment; other lines to their accounts | cash back: credit bank, debit the chosen account |
| bill | expense/asset per category line, item expense account | A/P | |
| bill_payment | A/P | pay-from bank or card | links per bill; vendor credits applied in the same payment |
| expense / check | expense per line | bank | |
| cc_charge / cc_credit | expense per line / card | card / expense per line | |
| vendor_credit | A/P | expense per line | |
| journal_entry | as entered | as entered | A/R and A/P lines need a contact |
| transfer | to-account | from-account | |
| tax_payment | agency's tax payable | bank | linked to the tax return |
| inventory_adjustment | inventory asset / adjustment account | the other one | phase 3 |
| estimate, purchase_order, statement | none | none | non-posting documents |
| reconciliation adjustment | journal_entry, is_adjusting, against Reconciliation Discrepancies | | only when the user finishes with a difference |

`void` keeps the header and lines, deletes the ledger entries, and sets `status = voided`, `total = 0`. `delete` removes everything (audit keeps the copy). Both go through the closing-date and reconciled checks.

**Seed on company creation (F01):** `create_company()` makes the company and the admin membership. Then `seed/coa.ts` inserts a chart of accounts written for this app (not copied from the original) with every `system_role` account: A/R, A/P, Undeposited Funds, Opening Balance Equity, Retained Earnings, Uncategorized Income/Expense/Asset, Sales Discounts, Reconciliation Discrepancies, Stripe Clearing and Owner's Draw. It also seeds default terms (Due on receipt, Net 15/30/60), payment methods and number sequences.

## Schema

Tables: 43 (see `schema.sql`; it loads cleanly on Postgres 15/16 with Supabase's `auth` schema). Access rules: **RLS**, applied to Drizzle as above.

| group | tables |
| --- | --- |
| company + access (5) | companies, company_secrets, company_members, invitations, audit_events |
| lists (13) | accounts, terms, payment_methods, classes, locations, contacts, items, bundle_components, tax_agencies, tax_rates, tax_codes, tax_code_rates, form_styles |
| transactions (6) | transactions, transaction_lines, ledger_entries, transaction_links, number_sequences, recurring_templates |
| banking (8) | bank_connections, bank_accounts, bank_feed_txns, bank_feed_matches, bank_rules, import_jobs, reconciliations, cleared_items |
| tax, files, comms, payments (7) | tax_returns, attachments, attachment_links, email_messages, online_payments, webhook_events, saved_reports |
| phase 3 (4) | time_activities, budgets, budget_lines, trips |

Design decisions, with where they came from:

- **One `transactions` table for every form** (txn_type + shared columns + `details jsonb`), not 20 tables. Each form in the original (S21-S37) is a header + lines + posting. Reports, search, attachments, audit and links all need "any transaction". The API's per-type entities map onto `txn_type`.
- **Document lines vs ledger entries are separate.** `transaction_lines` holds what the user typed: item, qty, rate, tax code. `ledger_entries` holds what it posted. Reports read only `ledger_entries`, and forms read only lines.
- **Customers, vendors and employees share `contacts`** with one unique display name across all three, as the original enforces (S18). Projects are sub-customers (`is_project`), as in the API.
- **Accounting dates are `date`, not `timestamptz`.** An invoice dated Jan 31 is Jan 31 in the company's time zone, wherever the user is. Instants (sent_at, completed_at) are `timestamptz` UTC. This is deliberate and the only exception to the "always timestamptz" rule.
- **Money is `bigint` cents.** Unit rates are `numeric(18,4)` cents, because a $0.125 unit price is real. Line amounts round half-up to whole cents once, at the line. Tax is computed per line per rate, then summed per agency.
- **Hard constraints are in the database, not the UI:** unique invoice numbers per type (`transactions_doc_number_unique`), the number sequence row lock (`next_doc_number`), one in-progress reconciliation per account (`reconciliations_one_open`), one system account per role, bank line dedupe (`unique (bank_account_id, external_id)`), webhook dedupe (`unique (provider, external_event_id)`), email dedupe (`email_messages.idempotency_key`), and balanced entries / closing date / reconciled lock (triggers).
- **Secrets are never in readable tables.** The Plaid access token is in Supabase Vault (`access_token_secret_id`). The closing-password hash is in `company_secrets`, which has RLS and no policies, so only the server reads it.

Verified: `schema.sql` loaded into PGlite (Postgres 16 in WASM) with a stubbed `auth` schema. Smoke tests passed:
- a balanced entry posts, and an entry off by 1 cent is rejected;
- an entry in a closed period is rejected;
- changing the amount of a reconciled transaction is rejected, while editing its memo is allowed;
- doc numbers come out as 1001, 1002;
- audit rows are written.

RLS policies were not exercised, because PGlite runs as superuser. Test them on a Supabase branch in M0.

## API

Web forms call server actions. The mobile app and webhooks call route handlers under `/api/v1`. Both call the same `services/*` functions, so the table below is the contract for either.
- Auth is a Supabase session. "writer" means admin, standard or accountant.
- Every input is a zod schema in `contracts/`.
- Errors come back as `{code, message, hint}`. `hint` is the trigger's hint (`closing_date`, `reconciled`), so the UI can show the password prompt or the reconciled-edit warning.

### F01 Set up the company and connect a bank

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| POST /api/v1/companies | `create_company()` + seed the COA, terms, methods and sequences | signed-in user with no company | name, industry, entity_type, fiscal_year_start_month, accounting_method, timezone | company | F01 |
| PATCH /api/v1/companies/current | company profile and preferences (S43) | admin | partial company + settings | company | F01, F13 |
| POST /api/v1/bank/link-token | Plaid link token (phase 2) | writer | — | link_token | F01 |
| POST /api/v1/bank/connections | exchange the public token, save it to Vault, create bank_accounts mapped to COA accounts (new or existing), start the first sync | writer | public_token, accounts[{external_id, account_id or new_account, history_start_date}] | connection + bank_accounts | F01 |
| POST /api/v1/bank/connections/:id/refresh | queue a sync now | writer | — | 202 | F02 |
| POST /api/v1/bank/connections/:id/reauth | update-mode link token for ITEM_LOGIN_REQUIRED | writer | — | link_token | F01 edge |
| DELETE /api/v1/bank/connections/:id | remove at Plaid, keep the imported lines | admin | — | 204 | — |

### Lists: accounts, contacts, items (used by most flows)

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /api/v1/accounts | COA with balances as of a date, tree-ordered | member | as_of, include_inactive | accounts[] + balance | F11, S13 |
| POST /api/v1/accounts | create account (+ opening balance JE against Opening Balance Equity) | writer | type, detail_type, name, number, parent_id, opening_balance, as_of | account | S14 |
| PATCH /api/v1/accounts/:id | edit or inactivate (blocked for system accounts and accounts with an open reconciliation) | writer | partial | account | S14 |
| GET /api/v1/accounts/:id/register | ledger lines with running balance and C/R status | member | from, to, cursor | rows[] | S15 |
| GET /api/v1/contacts | list and search by kind | member | kind, q, status, cursor | contacts[] | S16, S28 |
| GET /api/v1/contacts/money-bar | totals for the money bar (estimates, unbilled, overdue, open, paid 30 d) | member | kind | segments[] | S16, S28 |
| POST /api/v1/contacts | create (inline "+ Add new" too) | writer | contact | contact | F04 |
| PATCH /api/v1/contacts/:id | edit, inactivate, or anonymize (erasure keeps the ledger) | writer | partial | contact | — |
| GET /api/v1/contacts/:id | detail with summary and transactions | member | cursor | contact + txns | S17, S29 |
| GET /api/v1/contacts/:id/open-documents | open invoices and credits (customer) or bills and vendor credits (vendor) | member | — | documents[] | F06, F08 |
| GET /api/v1/items | list and search | member | q, type, status | items[] | S19 |
| POST /api/v1/items | create | writer | item | item | S20 |
| PATCH /api/v1/items/:id | edit or inactivate | writer | partial | item | S20 |

### F04, F06, F07, F08, F12, F18: transactions (one route set for every form)

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /api/v1/transactions | list with filters (type, status incl. overdue, contact, date, amount, doc number) | member | filters, cursor | txns[] | S27, F11 drill-down |
| GET /api/v1/transactions/:id | header, lines, links, attachments, email history, cleared state | member | — | txn | all forms |
| POST /api/v1/transactions | validate by type → number → lines → post → links → open balances → audit, all in one DB transaction | writer | `{txn_type, ...}` discriminated union | txn | F04, F06, F08, F12, F18 |
| PATCH /api/v1/transactions/:id | edit and re-post | writer | partial + If-Match version (+ closing_token, reconciled_confirmed) | txn | all |
| POST /api/v1/transactions/:id/void | void (keeps the document, removes postings) | writer | closing_token?, reconciled_confirmed? | txn | — |
| DELETE /api/v1/transactions/:id | delete | writer | closing_token?, reconciled_confirmed? | 204 | — |
| POST /api/v1/transactions/:id/convert | estimate → invoice, PO → bill, billable lines → invoice | writer | target_type, line selection | new txn | F07 |
| POST /api/v1/transactions/:id/send | render the PDF, create a public token for invoices and estimates, queue the email | writer | to, cc, subject, body | email_message | F04, F07 |
| GET /api/v1/transactions/:id/pdf | the PDF | member | — | application/pdf | F04 |
| GET /api/v1/deposits/pending | payments sitting in Undeposited Funds | member | — | payments[] | F06 |
| POST /api/v1/closing/verify | check the closing password, return a 5-minute closing token bound to this user | writer | password | closing_token | F13 edge |

### F05 Customer pays online

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /pay/:token | public invoice page (S22); marks viewed_at on first open | anyone with the link (token hash lookup, service role, this invoice only) | — | page | F05 |
| GET /pay/:token/pdf | PDF of that invoice | anyone with the link | — | application/pdf | F05 |
| POST /api/public/pay/:token/intent | create or reuse the Stripe PaymentIntent for the open balance (idempotency key = invoice id + balance) | anyone with the link | method (card, us_bank_account) | client_secret | F05 |

### F02, F03, F09, F17 Banking, rules, receipts, import

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /api/v1/bank/accounts | the cards: bank balance, book balance, count to review | member | — | cards[] | S05 |
| GET /api/v1/bank/feed | lines by tab, with suggestion and rule | member | bank_account_id, status, q, cursor | lines[] | F02 |
| POST /api/v1/bank/feed/:id/accept | add (create an expense/deposit/transfer/etc. from the line and auto-clear it) or match (link to existing transactions, total must equal the line) | writer | `{mode: add, txn}` or `{mode: match, transaction_ids[]}` | line + txn | F02, F05, F06, F08 |
| POST /api/v1/bank/feed/:id/exclude | exclude (personal or duplicate) | writer | — | line | F02 |
| POST /api/v1/bank/feed/:id/undo | back to For review; deletes the created txn or unlinks the match | writer | — | line | F02 edge |
| POST /api/v1/bank/feed/batch | accept suggestions or exclude in bulk | writer | ids[], action | results[] | F02 |
| POST /api/v1/bank/imports | upload CSV/QFX/OFX, sniff columns | writer | file (signed upload), bank_account_id | import_job + preview | F02, S07 |
| POST /api/v1/bank/imports/:id/commit | apply the mapping, insert with dedupe, run rules | writer | mapping, date_format, sign_convention | counts (new, duplicate, error) | S07 |
| GET /api/v1/bank/rules | rules in priority order | member | — | rules[] | F03 |
| POST /api/v1/bank/rules | create (optionally from a feed line) | writer | rule | rule | F03 |
| PATCH /api/v1/bank/rules/:id | edit or toggle | writer | partial | rule | F03 |
| POST /api/v1/bank/rules/reorder | set priorities | writer | ids[] | rules[] | F03 |
| DELETE /api/v1/bank/rules/:id | delete | writer | — | 204 | F03 |
| POST /api/v1/attachments | signed upload URL + row; receipt flag queues OCR | writer | file meta, is_receipt | attachment + upload_url | F09, S52 |
| POST /api/v1/attachments/:id/links | attach to a transaction or contact | writer | transaction_id or contact_id | link | S21, S30 |
| GET /api/v1/receipts | receipts by status, with extracted fields and match candidates | member | status | receipts[] | S09, F09 |
| POST /api/v1/receipts/:id/accept | create an expense from the receipt or attach it to the matched bank line's transaction | writer | `{mode, ...}` | txn | F09 |
| POST /api/v1/imports | import customers, vendors, items, accounts or invoices: upload + sniff | admin | file, kind | import_job + preview | F17 |
| POST /api/v1/imports/:id/commit | validate all rows, then import all-or-nothing | admin | mapping | counts or error_rows | F17 |

### F10, F13 Reconcile and close

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /api/v1/reconciliations | history per account, plus the in-progress one | member | account_id | list | S10, S12 |
| POST /api/v1/reconciliations | start: beginning balance = last completed ending balance; warns if the cleared total has drifted since then | writer | account_id, statement_end_date, ending_balance | reconciliation | F10 |
| GET /api/v1/reconciliations/:id | uncleared items up to the statement date, cleared total, difference | member | — | workspace | S11 |
| PATCH /api/v1/reconciliations/:id | edit info (date, ending balance) | writer | partial | reconciliation | F10 edge |
| PUT /api/v1/reconciliations/:id/items | tick or untick (upsert cleared_items as 'cleared') | writer | transaction_ids[], cleared bool | difference | F10 |
| POST /api/v1/reconciliations/:id/finish | difference must be 0, or accept_difference=true posts an adjusting JE; marks items reconciled | writer | accept_difference | reconciliation + report | F10 |
| POST /api/v1/reconciliations/:id/undo | latest completed only: items go back to cleared, the adjusting JE is voided | admin, accountant | — | reconciliation | F10 edge |
| GET /api/v1/reconciliations/:id/report | report (PDF or JSON) | member | format | report | S12 |
| PUT /api/v1/closing | set the closing date and password (argon2id in company_secrets) | admin | closing_date, password | ok | F13 |

### F11 Reports and dashboard

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /api/v1/reports/:key | run a report: `profit_loss`, `balance_sheet`, `cash_flow`, `general_ledger`, `transaction_detail`, `trial_balance`, `ar_aging`, `ap_aging`, `customer_balance`, `vendor_balance`, `sales_by_customer`, `sales_by_item`, `expenses_by_vendor`, `sales_tax_liability`, `vendor_1099_summary`, `audit_log`, `reconciliation`, `budget_vs_actual` (p3) | member (reports_only too) | from, to, basis (cash, accrual), columns (total, month, quarter, class, location, customer), compare (prev_period, prev_year), filters | `{rows: tree, columns, totals}` with drill-down params per cell | F11 |
| GET /api/v1/reports/:key/export | PDF or CSV of the same params | member | params, format | file | F11 |
| GET /api/v1/saved-reports | list | member | — | saved[] | S39 |
| POST /api/v1/saved-reports | save params | member | name, key, params | saved | S39 |
| DELETE /api/v1/saved-reports/:id | delete | creator or admin | — | 204 | S39 |
| GET /api/v1/dashboard | widget data (bank cards, P&L this period, expense breakdown, invoice money bar, sales trend) | member | period | widgets | S02 |
| GET /api/v1/search | global search over contacts, doc numbers, amounts and memos | member | q | results by group | S04 |

### F14 Sales tax

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /api/v1/tax/setup | agencies, rates, codes | member | — | setup | S42 |
| POST /api/v1/tax/agencies | agency + its liability account | admin, accountant | name, frequency, start_date | agency | F14 |
| POST /api/v1/tax/rates | rate under an agency | admin, accountant | agency_id, name, rate_percent | rate | F14 |
| POST /api/v1/tax/codes | single or combined code | admin, accountant | name, rate_ids[] | code | F14 |
| PATCH /api/v1/tax/:kind/:id | edit or inactivate (a rate change is a new rate, never an edit of a used one) | admin, accountant | partial | row | F14 |
| GET /api/v1/tax/returns | returns by status (S41) | member | status | returns[] | F14 |
| POST /api/v1/tax/returns/:id/file | lock the period's amount, apply adjustments, mark filed | admin, accountant | adjustment_cents, adjustment_account_id, reason | return | F14 |
| POST /api/v1/tax/returns/:id/payments | record a payment (tax_payment txn + link) | writer | amount, date, bank_account_id | txn | F14 |

### F16, F20 Recurring and statements

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /api/v1/recurring | templates | member | — | templates[] | S38 |
| POST /api/v1/recurring | create (from a form's "Make recurring") | writer | template | template | F16 |
| PATCH /api/v1/recurring/:id | edit, pause or resume | writer | partial | template | F16 |
| DELETE /api/v1/recurring/:id | delete (generated transactions stay) | writer | — | 204 | F16 |
| POST /api/v1/recurring/:id/use | create a transaction now from an unscheduled or reminder template | writer | overrides | txn | F16 |
| POST /api/v1/statements | statements for many customers: create statement docs, PDFs and emails | writer | type (balance_forward, open_item, transactions), from, to, customer_ids[] | statements[] | F20 |

### F19 Settings, users, styles, audit

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /api/v1/members | members and pending invites | admin | — | members[] | S45 |
| POST /api/v1/invitations | invite (token emailed, hash stored, expires in 7 days) | admin | email, role | invitation | F19 |
| POST /api/v1/invitations/accept | accept with token after sign-in | invited user | token | membership | F19 |
| PATCH /api/v1/members/:id | change role or remove (the last admin can't be removed or demoted) | admin | role, status | member | F19 |
| GET /api/v1/form-styles | templates | member | — | styles[] | S44 |
| POST /api/v1/form-styles | create | admin | style | style | S44 |
| PATCH /api/v1/form-styles/:id | edit, set default | admin | partial | style | S44 |
| GET /api/v1/audit | audit log with filters and a per-entity diff | admin, accountant | user, entity, date, cursor | events[] | S46 |
| GET /api/v1/lists/:kind | terms, payment methods, classes, locations | member | — | rows[] | S51 |
| POST /api/v1/lists/:kind | create | writer | row | row | S51 |
| PATCH /api/v1/lists/:kind/:id | edit or inactivate | writer | partial | row | S51 |

### F15 Mobile extras (phase 3)

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| POST /api/v1/trips | upload trips recorded on the device (batched, client ids for dedupe) | member | trips[] | trips[] | F15 |
| PATCH /api/v1/trips/:id | classify business or personal, purpose, vehicle | member (own trips) | partial | trip | F15 |
| GET /api/v1/trips | list + deduction summary at the IRS rate set in settings | member | from, to, purpose | trips[] + summary | F15 |
| POST /api/v1/time | time entry | writer, time_only | entry | time_activity | S53 |

Routes: 99 (96 under `/api/v1` and `/api/public`, plus the 3 webhooks below), plus the 2 public `/pay/:token` pages.

### Webhooks in

| path | events | does |
| --- | --- | --- |
| POST /api/webhooks/stripe | `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.processing` (ACH), `charge.refunded`, `payout.paid` | verify the signature → insert into `webhook_events` (unique id; a duplicate returns 200 and stops) → Inngest event. Succeeded: create a payment (deposit to Stripe Clearing) applied to the invoice, and post the fee as an expense. Payout: create a suggested deposit (Stripe Clearing → bank) for the feed to match |
| POST /api/webhooks/plaid | `SYNC_UPDATES_AVAILABLE`, `ITEM_LOGIN_REQUIRED`, `PENDING_EXPIRATION`, `USER_PERMISSION_REVOKED` | verify the JWT signature → dedupe → sync job, or mark the connection `needs_reauth` and show the banner on S05 |
| POST /api/webhooks/email | Postmark delivery, bounce, open, spam complaint, and inbound (receipts@your-domain) | update `email_messages.status` and `sent_at`/viewed state. Inbound: save the attachments as receipts (source = email) and queue OCR. Only for senders that are company members |

Webhooks out: none.

### Jobs (Inngest)

| job | schedule / trigger | does |
| --- | --- | --- |
| bank.sync | Plaid webhook; manual refresh; every 6 h fallback | `/transactions/sync` from the saved cursor. Insert added (dedupe), update modified, mark removed. Save the cursor last, after rows commit |
| bank.suggest | after every sync or import commit | per new line, in order: (1) rules by priority, (2) match candidates (open invoices/bills/payments/deposits with the same amount within ±10 days, payee similarity), (3) transfer detection (opposite amount in another bank account ±3 days), (4) the last category used for this payee. Auto-confirm rules post immediately |
| receipts.extract | attachment uploaded with the receipt flag | Claude vision → `extracted` JSON → match candidates in the feed → status `needs_review` |
| recurring.run | daily 05:00 in the company time zone | due scheduled templates (`next_run_on - days_in_advance <= today`): create the txn, auto-send if set, advance `next_run_on`, bump occurrences. Idempotent on (template, occurrence date) |
| invoices.remind | daily 09:00 company tz | reminder emails per the settings rules (e.g. 3 days before due, 1/7/14 days after). `idempotency_key = reminder:<invoice>:<offset>` |
| tax.periods | 1st of each month | create the `tax_returns` rows for periods that have ended, per agency frequency. Compute tax due from ledger tax lines |
| email.send | event (queued `email_messages`) | render, send via Postmark, store the provider id. Up to 5 retries with backoff |
| imports.process | import commit | large imports in chunks, all-or-nothing (staging + one final DB transaction) |
| cleanup | weekly | delete attachments never linked and older than 30 days, expired invitations, and webhook_events older than 90 days |
| books.check | nightly | trial balance must equal 0. The A/R and A/P control accounts must equal the sum of open documents, and the bank book balance must match the last reconciliation's cleared total. Any break emails the admin and Sentry |
| backup.export | nightly | pg_dump to R2 (separate from Supabase PITR) |

## The parts that bite

- **Ledger correctness (the riskiest part).** Edits re-post, voids remove postings, and payments split across invoices. A rounding cent anywhere and the books don't tie.
  - Write posting as pure functions (`txn → entries[]`) with unit tests per type.
  - Add a property test: random sequences of create/edit/void/pay leave the trial balance at 0, and A/R equals the open invoices.
  - The `books.check` job runs the same check in production.
- **Cash vs accrual.** Accrual reads ledger entries by `txn_date`. Cash basis re-times income and expense to the payment:
  - for each payment application, take the invoice's posted income/expense lines, pro-rated by `applied / invoice total`, dated at the payment date;
  - A/R and A/P disappear.
  - Write it as one SQL function, `ledger_cash_basis(company, from, to)`, and test it against hand-worked examples before you trust it.
- **Time zones.** Business dates are `date` in the company's time zone. "Today" (overdue, recurring, closing) is computed with `now() at time zone companies.timezone`, never the server's or browser's clock. DST only matters for the 05:00/09:00 crons, which Inngest schedules with a TZ.
- **Idempotency.**
  - Webhooks arrive twice: `webhook_events` unique, processed once.
  - A Stripe success creates exactly one payment (`online_payments.stripe_payment_intent_id` unique).
  - Bank lines dedupe on `(bank_account_id, external_id)`. For file imports `external_id = sha256(account, date, amount, normalized description, n)`, where `n` is the occurrence count within that file. That way two identical $5 coffees on the same day both survive, but re-importing the same file adds nothing.
  - Reminder and recurring jobs use deterministic keys.
- **Races.**
  - Two users editing one invoice: `version` + If-Match → 409.
  - Doc numbers: the row lock in `next_doc_number` + the unique index.
  - Two people applying the same payment: open balances are recomputed in the posting transaction with `select ... for update` on the invoices touched, and `balance_cents >= 0` is a check constraint.
  - One open reconciliation per account: unique partial index.
  - Bank-line accept clicked twice: conditional update `where status = 'for_review'`.
- **Reconciliation drift.** When someone edits or deletes reconciled history, the next beginning balance stops matching. The triggers block it unless confirmed. When it happens anyway (confirmed edit, undo), S10 shows the drift and links the audit rows that caused it.
- **Rate limits.**
  - Plaid sync is per item and cursor-based, so no polling loops.
  - Postmark limits are far above one company.
  - Claude OCR: queue concurrency 2, retry on 429.
  - Public `/pay` routes are rate-limited per IP (Vercel middleware + Upstash). Tokens are 32 random bytes, stored only as a hash.
- **File size.** 25 MB cap in the DB and the signed upload. Images are downscaled on the client (mobile) before upload, and the original is kept only if it is under the cap.
- **Search.** `pg_trgm` GIN indexes on contact names, items, doc numbers and bank descriptions. Amount search is an exact `total_cents = $1` on the indexed columns. At this scale that's enough.
- **Realtime.** Not needed. Refetch after mutations. The bank feed polls every 30 s only while a sync job is running.
- **Offline (mobile, phase 3).** Receipt photos and trips queue locally (expo-sqlite) and upload when online, using client-generated ids for dedupe. Everything else is online-only.
- **Email deliverability.** Send from your own domain with SPF, DKIM and DMARC set (Postmark walks you through it), a separate message stream for invoices vs reminders, plain-text parts, and no link shorteners. Bounces mark the customer's email invalid on S18.
- **Multi-tenancy.** One company today, but `company_id` plus RLS everywhere means adding a second (a side business, say) is a sign-up, not a migration.
- **Data deletion (GDPR/CCPA-style requests).** Accounting records must be kept, typically 7 years. "Delete this customer" anonymizes the contact (`anonymized_at`, PII cleared) and keeps the transactions. Deleting the company cascades everything.
- **Security.** 2FA for admins. Vault for the Plaid token. Argon2id for the closing password. Signed, short-lived URLs for files. The service role key only in server modules that need it, with a lint rule banning its import elsewhere.
- **Sales tax.** Rates change, so a used rate is never edited: make a new one and inactivate the old. Exempt customers and non-taxable items. Rounding is per line, then summed. For your own business, set up only the jurisdictions you collect in. Automatic address-based rates (Stripe Tax/TaxJar) are a later option.

## Build order

Each milestone ends with something you can use on your real books.

**M0. Skeleton (2-3 days).** Next.js + Supabase project, `schema.sql` as migration 0001, `withUser` RLS wrapper, Sentry, CI (typecheck, unit tests, migration test on a Supabase branch that also tests RLS for each role).
Tables: all. Routes: none yet.

**M1. Vertical slice (about 1 week): sell something and see it in the books.**
Sign up → create company (seeded COA) → add a customer inline → invoice → receive payment straight to Checking → P&L shows the income, balance sheet shows the cash.
- Screens: S01 (one step: name + time zone), S21, S24, S13, S40 (P&L and BS only, accrual, no customize).
- Tables: companies, company_members, accounts, contacts, items, terms, transactions, transaction_lines, ledger_entries, transaction_links, number_sequences, audit_events.
- Routes: POST companies, GET/POST accounts, POST contacts, GET/POST items, POST/GET transactions (invoice, payment only), GET reports/profit_loss, GET reports/balance_sheet.
- Proves: the posting engine, the balance trigger, RLS through Drizzle, and reports from the ledger.

**M2. Must-haves, accounting core (2 weeks).**
- Screens: S02 (basic), S03, S13-S15, S35, S36, S43 (company + advanced), S46.
- Features: COA CRUD with sub-accounts and opening balances, register, JE, transfer, void/delete with re-post, close the books (closing password + override token), audit log, numbering.
- Routes: accounts/*, transactions PATCH/void/DELETE, closing/verify, PUT closing, companies/current, audit.

**M3. Must-haves, sales (2 weeks).**
- Screens: S16-S22, S24-S27, S37.
- Features: customers list with money bar, customer detail, products & services, invoice send (PDF + Postmark), customer view page (view tracking; the Pay button comes in M7), statuses including overdue, terms and due dates, receive payment across invoices, Undeposited Funds + bank deposit, sales receipt, credit memo + applying credits.
- Routes: contacts/*, items/*, transactions/:id/send, /pdf, deposits/pending, /pay/:token, webhooks/email (delivery/open).

**M4. Must-haves, purchases (1 week).**
- Screens: S28-S33, S52.
- Features: vendors, expense/check/CC charge, bill, pay bills batch, vendor credit, attachments.
- Routes: transactions (bill, bill_payment, expense, check, cc_*, vendor_credit), contacts/:id/open-documents, attachments/*.

**M5. Must-haves, banking from files (2 weeks).**
- Screens: S05, S07, S08.
- Features: bank accounts/cards, CSV/QFX/OFX import with mapping and dedupe, For review / Categorized / Excluded, add with splits, match to existing (single and multi), transfer detection, undo, rules with priority and auto-confirm, suggestion engine.
- Routes: bank/accounts, bank/feed/*, bank/imports/*, bank/rules/*. Jobs: bank.suggest.

**M6. Must-haves, reconcile and reports (2 weeks).**
- Screens: S10-S12, S39, S40 full.
- Features: reconcile (start, tick, difference, finish, finish with adjustment, save and resume, report), cash and accrual P&L, balance sheet, GL, transaction detail, A/R and A/P aging, date ranges, drill-down, PDF/CSV export.
- Routes: reconciliations/*, reports/:key (+ export). Jobs: books.check, backup.export.
- **End of phase 1: all 46 musts. Run your real books on it next to the original for one month-end before you switch.**

**M7. Should-haves (phase 2, 4-6 weeks), in this order:**
1. Plaid bank feeds (S06; link-token, connections/*, webhooks/plaid, bank.sync).
2. Online invoice payment via Stripe (S22 Pay; public intent route, webhooks/stripe, payout matching via Stripe Clearing).
3. Reconcile extras: undo, save for later and edit warnings, already partly done in M6.
4. Estimates → invoice (S23, convert).
5. Recurring transactions (S38, recurring/*, recurring.run).
6. Reminders and late fees (invoices.remind).
7. Sales tax (S41, S42, tax/*, tax.periods).
8. Receipts inbox + OCR + email-in (S09, receipts/*, receipts.extract).
9. Statements (S55), refund receipt, discounts and shipping.
10. Custom form styles (S44).
11. Users and roles + invitations (S45).
12. Import data (S47), cash flow statement, report customization + saved reports, global search (S04), 1099 tracking + summary report.

**M8. Could-haves (phase 3).**
- Expo app: S56 home, S57 receipt capture (reuses receipts/*), S60 bank review, S59 invoice with signature, S61 reports, then S58 mileage (trips/*, background location).
- Web: purchase orders (S34), billable expenses → invoice, time tracking (S53), classes and locations (S50; the columns already exist), budgets (S48), projects (S49), inventory with FIFO COGS (S20, S54; needs an `inventory_layers` table, not in schema yet), bundles, custom fields, tags, progress invoicing, AI chat over your own books.

**M9. Fixes from /replica-entrepreneur.** Once it has read what QuickBooks users complain about (bank-feed duplicates, price hikes, reconciliation pain, support), slot the fixes that matter to you between M7 items. Nothing here yet.
