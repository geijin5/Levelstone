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
