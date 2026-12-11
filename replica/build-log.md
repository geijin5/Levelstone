# Build log

One line per screen. Status: done = every state from the recon row; partial = works end to end, with gaps listed.
Checks every screen passes: 390px and 1440px with no sideways scroll, no console errors (`app/scripts/screens.mjs`), screenshot in `clone-screens/`.
The slice is covered keyboard-first by `app/test/e2e/slice.mjs` (`npm run e2e`): setup → invoice with a customer and a product added inline → receive payment → sales list → both reports → home.

| ID | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| shell | 2026-12-02 | done | stub page for each of the 46 unbuilt routes | Cache Components: anything reading the URL (`usePathname`) or the DB has to sit under `<Suspense>`, so the nav highlight streams in |
| S01 Company setup | 2026-12-02 | partial | sign-up/sign-in (single dev user until replica-backend), entity type, per-industry chart | none |
| S02 Home | 2026-12-02 | partial | bank feed balances (only book balances), expenses widget, P&L chart | none |
| S13 Chart of accounts | 2026-12-02 | partial | new/edit/inactivate (S14), filters, register links (S15) | none |
| S16 Customers | 2026-12-02 | partial | money bar filter on this list, sorting, customer detail (S17), edit (S18) | none |
| S21 Invoice | 2026-12-02 | partial | edit, send by email, PDF, sales tax, discounts; on phones the line table scrolls sideways instead of stacking | inline "add customer / add product" dialogs: the closing popover stole focus back from the dialog |
| S21 view (invoice / payment) | 2026-12-02 | partial | void, edit, history, attachments | none |
| S24 Receive payment | 2026-12-02 | partial | card payments, overpayment as a credit memo, applying existing credits | none |
| S27 Sales | 2026-12-02 | partial | date filter, type filter, batch actions, pagination | none |
| S39 Reports | 2026-12-02 | partial | 5 of 7 listed reports say "not built yet" (M6) | none |
| S40 Report view | 2026-12-02 | partial | cash basis, drill-down, compare periods, PDF/CSV export | retained earnings is computed from prior fiscal years at report time rather than posted, so the balance sheet always balances without a year-end close |

Cross-cutting fixes found while building:
- Primitive files marked `"use client"` exported plain helpers (`buttonStyles`, `formatMoney`); server pages can't call those. Moved them to `styles.ts` and `format.ts`.
- Screen-reader-only text in table cells is `position: absolute`. With no positioned ancestor it escaped the table's scroll box and made pages 400–650px too wide on phones. Fixed with `relative` on the table wrapper.
- Dialogs now focus their first field on open, so typing and Enter work without a mouse.

## Backend (/replica-backend, 2026-12-02)

| piece | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| auth pages (sign in, sign up, link, reset, confirm, check email) | 2026-12-02 | done | Google/Apple sign-in, 2FA | Next 16 keeps visited pages mounted but hidden, so tests must ignore hidden duplicate fields |
| account page (/account) | 2026-12-02 | done | list of signed-in devices | had to live outside the app shell: a user without a company must still be able to delete their account |
| RLS through userDb | 2026-12-02 | done | none | the app had been connecting as the owner, which skips RLS; the 19 ledger tests now run as a real user |
| Stripe webhook | 2026-12-02 | partial | pay page and intent route (M7), refunds, payouts | none |

Schema changes made here (nothing was deployed yet, so 0001 was edited in place): `auth.*` → `app_auth.*`; `on delete restrict` → `no action`, so erasing a company cascades in any order while deleting an account that's in use is still refused; the audit trigger skips the company being erased.

## M2 accounting core (/replica-build, 2026-12-02)

| ID | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S13 chart of accounts | 2026-12-02 | done | bank balance column (needs bank feed, M5), filters by type | none |
| S14 account form | 2026-12-02 | done | none | opening balances: the sign depends on the account's normal side; A/R and A/P refuse them (they must be real open invoices and bills) |
| S15 account register | 2026-12-02 | partial | inline edit row (edits go through each transaction's own form) | none |
| S35 journal entry | 2026-12-02 | done | classes column (M8); on phones the line table scrolls sideways inside its box | none |
| S36 transfer | 2026-12-02 | done | none | none |
| void / delete (S21 S24 S35 S36 views) | 2026-12-02 | partial | editing a saved invoice or payment and re-posting it | refusing while something depends on it (payments on an invoice, a payment in a deposit), and the closing password, both had to work inside one database transaction |
| S43 settings | 2026-12-02 | partial | logo (needs uploads, M4), sales/expense/payment preference tabs (M3 M4), numbering prefixes | the closing password lives where users can't read it, so it's checked with the owner connection and only then does the user's transaction get permission to write into the closed period |
| S46 audit log | 2026-12-02 | done | per-transaction before/after view | none |

Found while building: any page that looked up a record inside a streamed part of the page and
called `notFound()` made React log error 419 in the browser (BUG-009). Those pages now render a
not-found panel themselves. Also, React briefly leaves a hidden copy of streamed content in the
page before swapping it in; the e2e helpers `label()` and `seen()` match only visible elements.

Must-haves: 14 of 46 done (was 7). Parity 29.4 (was 19.9).

## M3 sales (/replica-build, 2026-12-02 to 2026-12-03)

| ID | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S16 customers | 2026-12-03 | done | none | none |
| S17 customer | 2026-12-03 | done | statement and estimate actions (M7, S55); notes history | none |
| S18 customer form | 2026-12-03 | partial | tax exemption (M6), opening balance as an open invoice, parent customer / sub-customers, attachments (M4) | display names are unique across customers *and* vendors (one index), so the message says so |
| S19 products and services | 2026-12-03 | done | categories, import (M8), inventory and bundles (M9) | none |
| S20 product form | 2026-12-03 | partial | image, sales tax category (M6), inventory and bundle types | none |
| S21 invoice edit and send | 2026-12-03 | done | discounts and shipping, tax (M6), attachments, form styles and logo | the edit rewrites lines and postings in one transaction and must check the new total against what's already paid or credited; the balance column had to be set in the same statement as the total or a check constraint fires mid-update |
| S22 customer view | 2026-12-03 | partial | the Pay button (M7) | (1) the "Viewed" signal: the owner previewing their own link must not count, so the page checks whether the visitor is a member of those books; (2) the page read the clock while Next was prerendering it, which Next reports as an error in the server log; it now opts out of prerendering and gets "today" from the database in the company's time zone |
| S25 sales receipt | 2026-12-03 | done | edit after saving (void and redo), refund receipt | none |
| S26 credit memo | 2026-12-03 | done | edit after saving; refund of a credit | none |
| S27 sales list filters | 2026-12-03 | done | saved views, bulk actions (batch send/print), CSV export | none |
| S37 bank deposit | 2026-12-03 | partial | cash back, other (non-customer) lines, deposit slip print | none |
| invoice PDF | 2026-12-03 | partial | logo, form styles, non-Latin fonts | the standard PDF fonts cover only Western European characters; anything else prints as "?" rather than failing the document. Embedding a Unicode font fixes it later |

One sales form serves invoices (new and edit), sales receipts and credit memos: same line table,
different header fields.

Email: every invoice send is logged in `email_messages` (sent or failed, with the error). One
message goes to each recipient so customers don't see each other's addresses. A new send makes a
new link and the old one stops working (only a hash of the token is stored). Invoice email is
limited to 100 per company per hour. In the test server it goes to the outbox, PDF attached as a
file next to the JSON.

Testing note: the e2e server runs `next start` on the last production build, so run
`npm run test:e2e` (build, then test), not just `playwright test`, after changing app code.

Known small gap: the invoice line table still scrolls sideways inside its box on phones (as on S35).

Must-haves: 21 of 46 done (was 14). Parity 37.7 (was 29.4).

## M4 purchases (/replica-build, 2026-12-03)

| ID | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S28 vendors | 2026-12-03 | done | CSV import (S47), bulk actions | sorting: Postgres `lower()` put "Ćurić" after "Z"; every name list now sorts with `Intl.Collator` (BUG-013, also fixed for customers and products) |
| S29 vendor | 2026-12-03 | done | 1099 summary report, notes history, attachments on the vendor | the tax ID is never sent back to the browser, only its last four; a blank field keeps the stored one |
| S30 bill | 2026-12-03 | partial | edit after saving (void and re-enter), billable lines, recurring bills (M7) | one money-out engine posts bills, expenses, checks, card charges and vendor credits; a duplicate bill number is per vendor, not per company |
| S31 pay bills | 2026-12-03 | done | print checks, pay by card credit | one payment per vendor across many bills, credits first, check numbers in sequence, all in one database transaction with the bills locked, so two tabs can't overpay; on phones the row needed its own layout |
| S32 expense | 2026-12-03 | partial | card credits (refunds), edit after saving, billable lines | check vs expense vs card charge is decided by the account, not a separate form |
| S33 vendor credit | 2026-12-03 | done | refund of a credit (money back from the vendor) | none |
| S52 attachments | 2026-12-03 | partial | attach on sales forms and while filling a form; signed direct uploads (Vercel caps a request at 4.5 MB, so files over that need them before deploy) | uploads go through a route, not a server action (actions cap bodies at 1 MB); the file type is decided by its bytes, in the browser first (so a refused file isn't uploaded) and again on the server; downloads are always "attachment" with a sandbox policy, or a 60-second signed URL from your own Supabase bucket |

Expenses list: every money-out transaction with type, status, date and payee filters and a money bar
(overdue, not yet due, paid in 30 days). Nav: Expenses and Vendors.

Keys (in `.env.example`, values yours): `DATA_ENCRYPTION_KEY` (encrypts vendor tax IDs; production
refuses to start encrypting without it), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
`SUPABASE_BUCKET` (a private bucket). Without Supabase keys, files stay in `.data/files`.

Seed: four vendors (one with an accented name, one 1099 contractor), bills (overdue, partly paid,
paid, not yet due), a vendor credit, card charges, a check and a payee-less expense.

Tests: 11 new browser tests (`e2e/m4-purchases.spec.ts`), 15 new unit tests; 149 browser and 95 unit
tests pass.

Must-haves: 25 of 46 done (was 21), 2 more partial. Parity 45.1 (was 37.7).

## M5 banking from files (/replica-build, 2026-12-03)

| ID | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S07 upload | 2026-12-03 | done | saved column mappings per bank, files over 3 MB | CSV is read in the browser so the column picker shows a live preview of what will be imported; the server reads the file again and never trusts the preview. Duplicates are counted per (day, amount, text), not just looked up, so two identical $5 coffees on one day both stay while a re-import adds nothing, and the same lines from a CSV and an OFX file aren't doubled |
| S05 bank transactions | 2026-12-03 | done | find-match by date range or amount search, reconciled-line lock (comes with S10), attachments from the row | a line becomes an expense, card charge, deposit, card credit (new type) or transfer by reusing the purchase engine inside the same database transaction; a database trigger sends a line back to For review when its transaction is voided or deleted from anywhere, so the bank and the books can't silently disagree; matching to an open invoice or bill records the payment for it, and Undo removes that payment |
| S08 rules | 2026-12-03 | done | rules on the memo or by payee list, a "test this rule" preview, copy a rule | an auto-add rule that hits a closed period mustn't fail the whole import: each runs in a savepoint and falls back to a suggestion |

Suggestions, in order: the first rule that fits, then a transaction already in the books for the same
amount within 10 days, then an open invoice or bill for that amount, then the other side of a
transfer in another account, then the category this payee was filed under last time.

Also: "Card credit" (a refund on a card) is a new transaction type with its own view, list entry and
void; deposits show their category lines; `txnHref` moved next to the labels so client screens can
link to transactions. The seed script runs with the server export condition (the file store is
server-only).

Seed: a Rideshare rule; a month of checking lines (bill payments, a check, parking, a transfer, a
deposit, interest) and card lines (two subscriptions, a purchase and its return); one line filed,
one excluded.

Tests: 11 new browser tests (`e2e/m5-banking.spec.ts`), 28 new unit tests (`test/bank-parse.test.ts`,
`test/banking.test.ts`).

Must-haves: 31 of 46 done (was 25). Parity 53.5 (was 45.1).

## M6 reconcile and reports (/replica-build, 2026-12-03)

| ID | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S10 reconcile start | 2026-12-03 | done | statement upload to pre-fill the ending balance | the beginning balance is never stored as the truth: it's worked out from the reconciled lines as they stand, so a reconciled line changed after an undo shows up as a changed beginning balance instead of a silent mismatch |
| S11 reconcile workspace | 2026-12-03 | done | sort and filter by amount or date range in the list, a warning on the form when a reconciled transaction opens | ticks are saved one by one as you go (and put back if the save fails), so Save for later is just leaving; lines already matched in the bank feed come ticked; finishing with a difference posts an adjusting journal entry against Reconciliation differences, which needs the closing password in a closed period; card accounts are reconciled to what's owed, with charges as money out |
| S12 history and report | 2026-12-03 | done | a PDF file of the report (the browser's print-to-PDF is used) | undo is for the latest one only, admins and accountants only; its lines stay ticked and the adjustment stays in the books. Finished dates are shown in the company's time zone, not UTC |
| S40 report (M6 part) | 2026-12-03 | done | cash-basis balance sheet, cash flow, saved and scheduled reports | cash basis moves each invoice and bill to when it was paid, in proportion to what was paid; credits applied to a document aren't re-timed (written in the footnote). Aging is as of any date, so it works out what was open then from payments and credits dated by then, not from today's balance |

Reports added: general ledger (with an account picked, it's transaction detail by account), trial
balance, A/R and A/P aging (summary and detail), cash basis on the P&L (defaults to the company's
method). Account rows on the P&L, balance sheet and trial balance open their lines in the general
ledger. Every report exports to CSV (UTF-8 with BOM for Excel; cells that start with = + - @ are
defused so a spreadsheet won't run them) and prints or saves as PDF without the app's header and
sidebar. Cash flow stays unbuilt.

Seed: last month's card statement reconciled; checking started, with the statement matching all
but the last two lines and about half of them ticked.

Tests: 6 new browser tests (`e2e/m6-reconcile.spec.ts`), 5 more in `e2e/f11-reports.spec.ts` (drill-down,
cash basis and export, which were blocked before); 16 new unit tests (`test/reconcile.test.ts`,
`test/report-detail.test.ts`). 143 unit tests pass.

Must-haves: 37 of 46 done (was 31). Parity 63.8 (was 53.5).

## Finishing must-haves: edit after saving (/replica-build, 2026-12-03)

| ID | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S30 S32 S33 edit | 2026-12-03 | done | bill payments and card credits still void-and-redo | the guards: once paid or used the vendor locks and the total can't drop below it; reconciled keeps date, amount and account; filed from a bank line keeps amount and account. Expense, check and card charge switch between each other on save |
| S25 S26 edit | 2026-12-03 | done | no edit screenshot (the seed has no receipt or memo, and adding one shifts totals other specs check); the form is S25/S26 prefilled | a receipt in a bank deposit keeps its total and account; a bigger credit memo tops up open invoices |

| S24 S31 S37 edit | 2026-12-03 | done | no deposit edit screenshot (the seed has no deposit) | payments are a re-application, not a re-post: the old applications come off, the invoices or bills are rebalanced, then the new ones go on, all in one transaction. The edit screens list balances as they'd be without this payment so its own invoices stay editable. A payment in a deposit, from a bank line or from card processing keeps its amount, account and customer; a deposit can swap its payments. Bill payments got their own edit screen, since Pay bills pays many vendors at once |

| S35 S36 edit, money in | 2026-12-04 | done | none for this must-have | a journal entry has no account on its row, so the database's reconciled guard can't see its lines: the edit service checks that the lines on a reconciled account, or on a bank line's account, still add up to what they did. Card credits and deposits filed from a bank line are split by category, not made of payments; yesterday's deposit editor would have swapped categories for payments (BUG-026). They now open the purchase form in a money-in mode |
| F10 reconciled notice | 2026-12-04 | done | | one server component on every transaction page; the edit forms already locked the fields |

Nothing is void-and-redo any more.

Tests: `test/purchase-edit.test.ts` (10), 3 in `test/sales.test.ts`, `test/payment-edit.test.ts` (8),
`e2e/edit-purchases.spec.ts` (8), `e2e/edit-sales.spec.ts` (3), `e2e/edit-payments.spec.ts` (4).

## Finishing must-haves: sales (/replica-build, 2026-12-04)

| ID | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S21 S27 invoice drafts | 2026-12-04 | done | drafts take the next invoice number when saved (deleting one leaves a gap) | a draft is an invoice with its lines and no ledger lines and a zero balance, so every money query (balances, aging, open invoices, payments, the bank feed) already leaves it out. Finishing one posts it through the same edit service, so a closed period still asks for the password. A draft can't be sent, voided or opened by link, and a finished invoice can't go back. At 390px the new invoice footer has room for three buttons, so Save and new gives way to Save draft on phones |
| S18 tax-exempt customers | 2026-12-04 | done | it changes no amounts yet: sales tax on invoice lines is its own should-have | the reason list is our own wording; the database refuses an exempt customer with no reason, and a taxable one with a stale reason |
| Invoice PDF fonts | 2026-12-04 | done | Chinese, Japanese and Korean (the fonts are several megabytes each) and right-to-left scripts (pdf-lib has no bidirectional layout) still print as ? | bigger than it looked. pdf-lib's own font subsetting dropped most letters from Noto Sans (the PDF kept the text, but the page printed gaps). The fix cuts each font down with HarfBuzz (subset-font) to the characters the document uses and embeds that as it is: a typical invoice is about 40 KB. Text is split into runs, Noto Sans first and Noto Emoji next, with ? only when neither has the character. A test opens the fonts inside the PDF and checks the letters have outlines |

Tests: `test/sales-finish.test.ts` (8), `e2e/sales-finish.spec.ts` (6).

## Finishing must-haves: accounting (/replica-build, 2026-12-04)

| ID | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S15 register edit in place | 2026-12-04 | done | rows with more than one other account (invoices, bills, payments, deposits of payments, splits) open their own form instead; adding rows is for bank and card registers only (other accounts use a journal entry); no keyboard shortcut to open the next row | each row knows its kind (one-category expense or money in, transfer, or two-line journal entry) and saves through the same update service the full form uses, so the version check, the closing password, reconciled lines and bank-line locks all apply unchanged. The amount column, not a type picker, says the direction: in a card register "Charges" is the credit side, so the column is mapped to debit or credit from the account's normal balance. An expense can't flip to money in from the register; a transfer or journal entry can. The edit panel spans the row and sticks to the left edge, so on a phone it fits the screen while the table scrolls behind it |
| S18 S29 customer and vendor opening balances | 2026-12-04 | done | only on a new customer or vendor (afterwards, add an invoice or bill); one amount, not a list of old invoices | the customer and its opening invoice save in one database transaction, so a refused amount saves neither. The invoice needs a product, so the first one makes an "Opening balance" service that posts to Opening balance equity; the bill uses Opening balance equity as its category. Both are ordinary open documents marked as opening balances, so they age, take payments, and can be edited or voided |
| S01 starter chart by kind of business | 2026-12-04 | done | a company that already exists can't add a kind's accounts later (add them by hand on the chart) | seven kinds on top of the base chart, 6 to 10 accounts each, all named for this app; a test checks no kind repeats a base name or number. Setup shows what the chosen kind adds before you create the books |

Tests: `test/accounting-finish.test.ts` (15), `e2e/accounting-finish.spec.ts` (10).

## Attachments finishing (2026-12-04)

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S52 direct uploads | 2026-12-04 | done | not yet run against a live Supabase bucket (no keys here): the request shapes are unit-tested against its public REST API | three steps instead of one post: start (a pending row and a signed URL), the browser sends the bytes itself, finish (the server reads the first 8 KB, checks the type and real size, and either marks it ready or deletes row and file). Pending files are invisible everywhere and swept daily. Locally the "bucket" is a route that takes one PUT per token, stores only the token's hash, and stops writing at the declared size |
| S20 S25 S26 S30 S32 S33 files on new forms | 2026-12-04 | done | journal entries and transfers take files on their page, not while being filled in | files upload as they're dropped, so a big scan is done by the time you press Save; saving attaches them in the same request. Taking one off deletes it. Save waits if a file is still uploading |
| S21 S27 S28 S36 S38 sales, journal and transfer views | 2026-12-04 | done | | none: the same panel as purchases |

Tests: `test/attachments-finish.test.ts` (8), `e2e/attachments-finish.spec.ts` (7). Old tests now use a `fileInput` fixture, because Next keeps the page you came from mounted but hidden, so a bare file-input selector found two.

## Launch (2026-12-05)

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| landing page (/welcome, shown at /) | 2026-12-05 | done | real logo and social image; a "beta" note once the beta starts; the privacy policy and terms links (launch-plan.md blocker 4) | the proxy rewrites "/" rather than redirecting, so the address stays "/" and signed-in people still get Home at the same address. Each claim was checked against the build log; one (adding files while filling in a journal entry) was wrong and reworded before it shipped |

Tests: `e2e/welcome.spec.ts` (5): the page, the button to sign-up, prices and no fake-proof wording, the FAQ by keyboard, phone width, and Home still at / when signed in.

## Free beta and deploy preflight fixes (2026-12-05)

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| records moved to replica/ | 2026-12-05 | done | | two scripts pointed at the old paths (the tokens npm script, screens.mjs); the full-repo sweep is now clean |
| /privacy, /terms | 2026-12-05 | draft | a lawyer's review (then REVIEWED = true in `(legal)/legal.tsx`); the three LEGAL env values | checking every sentence against the code found a real bug (BUG-036: deleted accounts left their files in storage) and three claims that weren't true yet (a sessions list, Stripe receiving data, a one-click export). They were reworded to what the app does today |
| social image | 2026-12-05 | done (placeholder) | the designer's version | needed metadataBase from APP_URL for an absolute address. All non-CSS colours (emails, this image) now come from BRAND_COLORS, which a unit test pins to the tokens; the same test fails on raw hex anywhere else in src |
| free beta | 2026-12-05 | done | a cap on beta sign-ups (launch-plan.md suggests about 30; not enforced in code) | the landing page, sign-up intro and FAQ now describe the beta, not a trial; a "Beta" label sits in the app header (`IN_BETA` in `lib/brand.ts`) |

Tests: `test/brand-colors.test.ts` (2), the BUG-036 case in `test/auth.test.ts`, `e2e/legal.spec.ts` (5); `e2e/welcome.spec.ts` updated for the beta.

## Beta cap (2026-12-05)

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| beta cap (sign-up, setup) | 2026-12-05 | done | a waitlist that collects emails (today the full notice points to the support address) | the count can't happen in the app: setup runs as the signed-in user, whose row-level security hides every other company, so `create_company` (security definer) now takes the cap, takes an advisory lock and counts. The setup form never showed its general error message, so a refusal would have been invisible; it does now. The full states need a server with a cap, so `e2e/beta-full.spec.ts` starts its own on port 3520 with a fresh database; the main suite runs with `BETA_MAX_COMPANIES=none` |

## Card payments and bank connections; free for everyone (2026-12-05)

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S22 Pay button, Settings → Card payments | 2026-12-05 | done | refunds, disputes, payouts and Stripe's fee posted automatically (today: by hand; the payout is a transfer from Card processor clearing) | the app serves many businesses, so one Stripe key for "your" invoices no longer fits: each business needs its own Stripe account (Connect). That opened a forgery path: any connected account could put another company's ids in a PaymentIntent's metadata, so the webhook now only trusts events from the account on file for that company |
| S06 Bank connections (Plaid) | 2026-12-05 | done | the OAuth redirect page some banks need on a phone's browser; two-factor sign-in before real bank data | the architecture planned Supabase Vault for the token, which PGlite doesn't have: it's encrypted with the existing field key in a server-only table instead. Overlap with uploaded statements is avoided by starting the feed the day after the last uploaded line. Pending lines are skipped so nothing changes amount after it's filed |
| landing, sign-up, terms, privacy, listing | 2026-12-05 | done | a lawyer's read of the new Card payments and Bank connections sections | "free" had to replace the beta-then-paid story everywhere it was told: landing, sign-up, terms, listing, pricing.md, launch-plan.md |

## Stripe fees, refunds and payouts; bank sign-in on phone browsers (2026-12-05)

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| Stripe money in the books (webhook, Settings → Card payments, Refund view) | 2026-12-05 | done | disputes; a payout that fails after it was paid | a refund has to land on documents, not just the ledger, or the invoice and A/R disagree: it uses up overpaid credit first, then reduces the payment's application so the invoice opens again, and a Refund posts A/R up and clearing down. Payouts can hold the business's other Stripe sales, so only the part traced back to invoices paid here (by PaymentIntent) is moved; the rest is counted in the memo |
| S06 OAuth return (`/banking/connections/oauth`) | 2026-12-05 | done | testing on a real phone against a real OAuth bank (needs your Plaid keys) | Link has to be reopened with the same token after a full-page trip to the bank, so the token (not the login) is kept in this tab's session storage for 30 minutes |

## Card disputes and failed payouts (2026-12-05)

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| Stripe disputes and failed payouts (webhook, Settings → Card payments lists, Card dispute view) | 2026-12-05 | done | responding to a dispute stays in Stripe's dashboard; a lost dispute leaves the invoice open for the business to write off | following a dispute through its balance transactions (not its status) is what keeps clearing right when events repeat or arrive out of order. A payout that comes back reaches the next payout as a single "payout failure" line, so the failed payout's own part from here is stored and counted then, even when it failed before it was ever recorded |

## Writing off after a lost dispute (2026-12-05)

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| Write off after a lost card dispute (invoice banner, Settings → Card payments, credit memo view) | 2026-12-05 | done | choosing a date other than today (void and redo, or record a credit memo by hand) | the write-off posts to an account, not an item, so the item-based credit memo editor had to refuse it rather than silently rewrite it |

## Bank clean-up: duplicates, misplaced statements, transfers filed twice (2026-12-09)

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| Banking → Clean up (`/banking/cleanup`), "Possible duplicate" suggestion on import | 2026-12-09 | done | moving single lines (today: a whole file at a time from the page; the service takes line ids); undoing a move in one step | found on real books: two Square statements (Square balance and Square Checking) uploaded into one account alongside the Square feed, so payout batches ("6 Activities") repeated the feed's sales and money moving between the two accounts was filed as owner draws and owner investment. The import's exact date+amount+text check can't see any of it. Same day and same text has to stay "not a duplicate", or a real second coffee from a later file gets flagged |

## Search, estimates, discounts, locations, receipts later, export, Square payouts (2026-12-10)

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S04 Search (`/search`) | 2026-12-10 | done | search box in the header (today: the page) | an amount like 0142 matched names too; amounts only match whole totals |
| Math in amount fields (every `inputMode="decimal"` input and MoneyInput) | 2026-12-10 | done | release notes | `(12.00)` is an accounting negative, not a sum, so it's left alone |
| Reports → Taxes → 1099 summary | 2026-12-10 | done | | the report existed under Vendors; it only needed listing |
| No-ads test (`test/no-upsell.test.ts`, `e2e/no-upsell.spec.ts`) | 2026-12-10 | done | the Playwright spec hasn't been run | |
| Discounts and shipping (invoice, sales receipt, estimate, recurring, PDF, pay page) | 2026-12-10 | done | discount before tax per line | the ledger had no line for a discount; it's a negative line to Sales discounts, and shipping makes its own income account on first use |
| S23 Estimates, customer accept page (`/estimate/<token>`), convert to invoice | 2026-12-10 | done | progress invoicing (part of an estimate at a time) | voiding the invoice had to reopen the estimate |
| Settings → Locations, location picker, P&L by location | 2026-12-10 | partial | classes | Square lines needed their Square location stored, and older lines only get it by reading the history again; the mileage line is left off a single location's P&L |
| Attach a file later (transaction page picker, Attachments → Attach dialog) | 2026-12-10 | partial | attach from a bank line; attach and remove aren't audited | |
| Settings → Export your books (zip) | 2026-12-10 | done | importing the zip back | no zip library: a small streaming writer (Node's zlib) so files don't all sit in memory; audit diffs carry whole rows, so tax IDs and token hashes are stripped from them too |
| Banking → Square payouts | 2026-12-10 | done | Stripe-style automatic transfer on payout (it's a button here) | a transfer couldn't match the other account's bank line once one side was matched: the "already matched" check now only counts lines in the same account (fixes manual transfers too) |
