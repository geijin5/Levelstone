# Bugs

Found by /replica-test, 2026-12-02. Build before fixes: 869b40d (suite added in 4024063). Browser: Microsoft Edge (Playwright `msedge` channel), 1440px and 390px. Each bug was reproduced by the named failing test, which stays in the suite.

| severity | found | fixed | open |
| --- | --- | --- | --- |
| S1 | 0 | 0 | 0 |
| S2 | 1 | 1 | 0 |
| S3 | 4 | 4 | 0 |
| S4 | 4 | 4 | 0 |

### BUG-001: Saving after the session expired fails with a broken page instead of going to sign in

- Severity: S2
- Flow / case: F04 / F04-E11 (applies to every form)
- Screen: S21 (any form with a server action)
- Build: 4024063  Browser / device: Edge, 1440px

Steps
1. Sign in, open New invoice, fill it in.
2. Let the session end (clear the `ledger_session` cookie).
3. Click Save.

Expected: sent to sign in; nothing half-saved.
Actual: nothing happens on screen; the page throws "An unexpected response was received from the server." The user is stuck on a form that will never save.
Evidence: test F04-E11 (page error + 45 s timeout waiting for /sign-in).
Suspected cause: `proxy.ts` answered the server-action POST with a 307 to the HTML sign-in page; the client router can't read that.
Status: fixed in 7a1d2e6 (proxy only redirects GET/HEAD; the action itself redirects, which the router follows).

### BUG-002: Impossible dates in a report URL break the report page

- Severity: S3
- Flow / case: F11 / F11-N1
- Screen: S40, S40b
- Build: 4024063  Browser / device: Edge, 1440px

Steps
1. Open `/reports/profit-and-loss?preset=custom&from=2026-02-30&to=2026-03-01`.

Expected: the report renders, ignoring the bad date.
Actual: no report heading; the page errors.
Evidence: test F11-N1.
Suspected cause: `isIsoDate` used `Date.parse`, which accepts 2026-02-30; Postgres rejects it.
Status: fixed in 7a1d2e6 (real calendar check, years 1900-2199; unit test `test/validators.test.ts`).

### BUG-003: A junk `?saved=` on New invoice crashes the page

- Severity: S3
- Flow / case: F04 / F04-E10
- Screen: S21
- Build: 4024063  Browser / device: Edge, 1440px

Steps
1. Open `/sales/invoices/new?saved=not-a-uuid`.

Expected: an empty new-invoice form.
Actual: no form; "Minified React error #441" in the console.
Evidence: test F04-E10.
Suspected cause: the param went straight into a uuid query.
Status: fixed in 7a1d2e6 (`isUuid` check; unit test).

### BUG-004: Report date fields have no accessible name

- Severity: S3
- Flow / case: F11 / F11-H1, A11Y-S40, A11Y-S40b
- Screen: S40, S40b
- Build: 4024063  Browser / device: Edge, both widths

Steps
1. Open Profit and loss with a screen reader, or run axe.

Expected: "From" and "To" are announced.
Actual: axe critical `label`: `input[name="from"]`, `input[name="to"]`, and the balance sheet's date are unlabelled.
Evidence: tests A11Y-S40@1440/390, A11Y-S40b@1440/390, F11-H1.
Suspected cause: raw `<input>` instead of the `Input` primitive, so the Field's id never reached it.
Status: fixed in 7a1d2e6.

### BUG-005: On a phone, Save on New invoice is off screen

- Severity: S3
- Flow / case: F04 / F04-E12
- Screen: S21 (and S24, every FormShell)
- Build: 4024063  Browser / device: Edge, 390×844

Steps
1. Open New invoice at 390px wide.

Expected: Save always in reach.
Actual: Save is below the fold (viewport ratio 0); you have to scroll an inner panel to find it.
Evidence: test F04-E12.
Status: fixed in 7a1d2e6 (footer is sticky to the bottom of the screen).

### BUG-006: Form screens have two `main` landmarks

- Severity: S4
- Flow / case: A11Y-S21, A11Y-S24
- Screen: S21, S24
- Build: 4024063  Browser / device: Edge, both widths

Steps
1. Open New invoice or Receive payment; list landmarks.

Expected: one main region.
Actual: FormShell's `<main>` nested inside the app shell's `<main>`.
Evidence: tests A11Y-S21@1440/390, A11Y-S24@1440/390.
Status: fixed in 7a1d2e6.

### BUG-007: Loading placeholders use a forbidden `aria-label`

- Severity: S4
- Flow / case: AUTH-A11Y
- Screen: auth card, Home, page headers (loading state)
- Build: 4024063  Browser / device: Edge

Steps
1. Run axe on `/sign-in` while the card is loading.

Expected: no violations.
Actual: axe serious `aria-prohibited-attr` on the skeleton div.
Evidence: test AUTH-A11Y.
Status: fixed in 7a1d2e6 (`role="status"`).

### BUG-008: Links inside sentences are told apart by colour only

- Severity: S4
- Flow / case: AUTH-A11Y
- Screen: sign up, sign in, check email
- Build: 4024063  Browser / device: Edge

Steps
1. Open `/sign-up`; look at "Already have one? Sign in".

Expected: the link is visible without colour (WCAG 1.4.1).
Actual: same weight, no underline; axe serious `link-in-text-block`.
Evidence: test AUTH-A11Y.
Status: fixed in 7a1d2e6 (underlined).

### BUG-009: Not-found links log a React error in the browser

- Severity: S4
- Flow / case: ISO-1, F11-N2, S15-E1, VOID-H2 (any stale or mistyped record link)
- Screen: S21 view, S24 view, S15, S35 view, S36 view, S40, unknown app routes
- Build: 1693367  Browser / device: Edge, 1440px

Steps
1. Open `/sales/invoices/not-a-uuid` (or any deleted record's link, or `/reports/no-such-report`).

Expected: a not-found message, quietly.
Actual: the message shows, but the browser logs "Minified React error #419" twice. Intermittent before M2, every time after.
Evidence: test VOID-H2 and a 5-URL debug run (all five logged the error); the guard fixture fails on page errors.
Suspected cause: `notFound()` thrown inside a streamed Suspense boundary; React reports switching that boundary to client rendering.
Status: fixed in the M2 commits below (a `Missing` panel rendered directly; Next's docs confirm streamed not-found keeps a 200 status either way, and the panel adds `noindex`).

## To check (suspected, not reproduced)

- Daylight saving around midnight in Chicago (manual M-7). Date helpers build local dates, so likely fine.
- Slow network / offline behaviour of Save (manual M-6). Double clicks were safe in every test.
- A real screen reader pass (M-5): axe is clean, but axe doesn't catch announcement order.
- Sign-in rate limit by IP (30 per 15 min) would also hit people behind one office NAT. Not a bug yet; revisit with 2FA.

## Checked and fine

Double submits (sign-up, setup, invoice, payment), two tabs overpaying one invoice, invoice number collision, huge amounts, open redirects through `?next=`, unsigned and replayed webhooks, cron without its secret, a second user opening the first user's links, a browser 14 hours ahead.
