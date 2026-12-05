# Bugs

Found by /replica-test, 2026-12-02 (M1-M2) and 2026-12-03 (M3, BUG-010 to BUG-012, build 607310d; M4, BUG-013 to BUG-017, build fa835df; M5, BUG-018 to BUG-020, build ef96260; M6, BUG-021 to BUG-024, build 4d5276f; edit after saving, BUG-025 by /replica-diff, build 93011e5; BUG-026 by /replica-build, build 2f52b01; BUG-027 by /replica-test, build 333ec5d; BUG-028 by /replica-diff, build 6817133; sales finishing, BUG-029 to BUG-032 by /replica-test, build c42310a; accounting finishing, BUG-033 by /replica-test, build fca37d8; attachments finishing, BUG-034 and BUG-035 by /replica-test, build cf6ab62; BUG-036 by /replica-deploy while writing the privacy policy, build 700c291). Build before fixes: 869b40d (suite added in 4024063). Browser: Microsoft Edge (Playwright `msedge` channel), 1440px and 390px. Each bug was reproduced by the named failing test, which stays in the suite.

| severity | found | fixed | open |
| --- | --- | --- | --- |
| S1 | 0 | 0 | 0 |
| S2 | 7 | 7 | 0 |
| S3 | 18 | 18 | 0 |
| S4 | 11 | 9 | 2 |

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
Status: fixed in bef2ffd (a `Missing` panel rendered directly; Next's docs confirm streamed not-found keeps a 200 status either way, and the panel adds `noindex`).

### BUG-010: When the email provider hiccups, customers who already got the invoice get it again

- Severity: S3
- Flow / case: F04 / F04-E19
- Screen: S21 (Send)
- Build: 607310d  Browser / device: n/a (server)

Steps
1. Send an invoice to two addresses, `a@` and `b@`.
2. The provider accepts `a@`, then errors once on `b@` (a timeout or a 5xx).

Expected: `a@` gets one copy; only `b@` is retried.
Actual: the whole list is retried, so `a@` gets 2 copies (up to 3 if the provider fails twice). The customer sees duplicate invoices from you.
Evidence: unit test "BUG-010" in `test/sales.test.ts`: received `["a@", "a@", "b@"]`.
Suspected cause: the retry loop in `sendInvoice` wrapped the loop over recipients.
Status: fixed in 12a2993 (each recipient is retried on its own; if some addresses still fail, the send is logged with who it didn't reach and the toast says so).

### BUG-011: A "Send again" that fails kills the link the customer already has

- Severity: S3
- Flow / case: F04 / F04-E20
- Screen: S21 (Send again), S22
- Build: 607310d  Browser / device: n/a (server)

Steps
1. Send an invoice. The customer gets a working link.
2. Click Send again while the email provider is down. You see "The email couldn't be sent".

Expected: nothing changed; the customer's first link still works.
Actual: the first link now says "This link doesn't work anymore", and no new link went out. The customer can't see the invoice until you resend successfully.
Evidence: unit test "BUG-011" in `test/sales.test.ts`: `docByToken(oldToken)` returned nothing.
Suspected cause: the new link's hash was written before the email was attempted.
Status: fixed in 12a2993 (the token is made first, stored only after at least one copy is delivered).

### BUG-012: A long name with no spaces makes pages scroll sideways on a phone

- Severity: S3
- Flow / case: F04 / F04-E18
- Screen: S21 view (and any page header or detail list with user text: S17, S25, S26, S37 views)
- Build: 607310d  Browser / device: Edge, 390×844

Steps
1. Create a customer named `Loooo…ng` (60 characters, no spaces) and invoice them.
2. Open the invoice at 390px wide.

Expected: the name wraps; the page fits the screen.
Actual: the page is 109px wider than the screen; the header line and the Customer value run off the right edge.
Evidence: test F04-E18 (`scrollWidth - innerWidth = 109`), screenshot in the test's failure artifacts.
Suspected cause: `break-words` (`overflow-wrap: break-word`) doesn't let a grid or flex item shrink below its longest word; the page header had no wrapping at all.
Status: fixed in 12a2993 (`wrap-anywhere` everywhere user text is shown, and on the page header).

### BUG-013: Names that start with an accent sort after Z

Severity: S4
Found: 2026-12-03, while building M4 (seeded vendor list), also present in customers and products since M3.
Steps: add a customer "Ćurić Studio" and one called "Zephyr". Open Customers.
Expected: Ćurić sorts with the Cs.
Actual: it's last, after Zephyr. Same on Products and services and on vendor pickers.
Evidence: the vendor-list assertion in `test/purchases.test.ts` ("saves a vendor with an encrypted, masked tax ID…": Ćurić before Landlord); e2e M4-V1 (Ćurić before Maple Row).
Cause: `order by lower(display_name)` compares bytes under the database's C collation.
Status: fixed in the M4 back-end commit (a01fd17): every name list sorts with `Intl.Collator`.

### BUG-014: The audit log says "cc charge" and "tax" instead of plain names

Severity: S4
Found: 2026-12-03 (M4).
Steps: in new books, add a vendor, edit it to track 1099 with a tax ID, record a card expense with Ref no. AUD-1. Open Settings → Audit log.
Expected: "Added Card charge AUD-1"; the vendor change lists "tax ID".
Actual: "Added cc charge AUD-1"; "Changed tax, track 1099" (the "_id" was trimmed off as if it were a link). Bill payments, checks, vendor credits, sales receipts and credit memos were lower-case too, and vendors showed as "Contact".
Evidence: e2e S46-E2 failed with the text above.
Cause: the audit log kept its own short list of transaction names, missing every type added after M2.
Status: fixed in 08f06df (one shared list of names; "tax ID", "account no.", "1099 tracking"; "Vendor:" and "Customer:" instead of "Contact:").

### BUG-015: Deleting a receipt leaves no trace in the audit log

Severity: S3
Found: 2026-12-03 (M4).
Steps: attach a file to an expense, then delete it on Settings → Attachments. Open the audit log.
Expected: the upload and the delete are both listed, with the file name and who did it.
Actual: nothing. Files weren't among the audited tables, so a receipt could disappear from the books without a record.
Evidence: e2e S46-E2 ("Attachment: audit-receipt.png" missing).
Status: fixed in 08f06df (migration 0003 audits attachments; "Attachments" filter on the log). Removing a file from one transaction (it stays in the list) is still not logged: see "To check".

### BUG-016: The Attachments page shows "undefined/undefined/Thu Dec 03" as the date

Severity: S3
Found: 2026-12-03 (M4). The seeded screenshots had no files, so it didn't show there.
Steps: upload any file, open Settings → Attachments.
Expected: the Added column reads 12/03/2026.
Actual: "undefined/undefined/Thu Dec 03".
Evidence: e2e M4-A1 (added assertion); unit "keeps a file for its own company only…".
Cause: the database driver returns a Date object, which was turned into text and cut to 10 characters.
Status: fixed in 08f06df (the date comes from the database as text, in the company's time zone, so a late-evening upload doesn't show tomorrow).

### BUG-017: Pay bills says "$100 is more than the $100 left" when a credit applies

Severity: S3
Found: 2026-12-03 (M4).
Steps: bill for $100, vendor credit for $30 from the same vendor. Pay bills, type 100.00 in the payment box, Save payments.
Expected: a message that $30 of credit comes off first, so the most to pay is $70, and how to pay it all in money instead.
Actual: "Bill CM-…: that's more than the $100.00 left to pay": contradicts what was typed. Workaround: untick "Use vendor credits first", or leave the box blank.
Evidence: e2e F08-E11; screenshot in the failure artifacts.
Status: fixed in 08f06df. The server's message for the same case (someone paid meanwhile) also gained its dollar sign.

### BUG-018: Searching bank lines for "$1,234.50" finds nothing

Severity: S3
Found: 2026-12-03 (M5).
Steps: upload a line of -1234.50. On Banking, search for `$1,234.50`, then `1234.5`.
Expected: the line is found either way, as it is for `1234.50`.
Actual: "No lines match". Only the amount typed exactly as digits with two decimals worked, because the search compared text. Workaround: type the amount with no dollar sign or comma and both decimals.
Evidence: e2e F02-E7; unit "BUG-018 an amount is found however it's typed".
Status: fixed in fc1a855. What's typed is read as money (sign, $ and commas ignored) and compared in cents.

### BUG-019: A transfer is only suggested on the account whose statement was uploaded second

Severity: S3
Found: 2026-12-03 (M5).
Steps: upload Checking with -275.00 "XFER OUT". Then upload Savings with +275.00 "XFER IN" the next day. Open Checking on Banking.
Expected: the Checking line suggests "Transfer to Savings", as the Savings line suggests "Transfer from Checking".
Actual: the Checking line says "Not categorized". Suggestions were worked out only for the lines just imported, and the other side didn't exist yet. Workaround: pick Savings as the category by hand.
Evidence: e2e F02-E3; unit "BUG-019 the first side of a transfer gets the suggestion once the other side arrives".
Status: fixed in fc1a855. After an import, waiting lines elsewhere that mirror a new line (opposite amount, within 3 days, nothing better suggested) are suggested again.

### BUG-020: No way to start a rule from a bank line

Severity: S3
Found: 2026-12-03 (M5).
Steps: on Banking, open a repeating line (a gym membership) to file it, and look for a way to make a rule for it.
Expected: as in the recon flow F03 (row → create rule → save), a rule can be started from the line, with its words and direction filled in.
Actual: no link. Workaround: Banking → Rules → New rule, and type the words again.
Evidence: e2e F03-H1.
Status: fixed in fc1a855. "Make a rule" in the line editor opens the rule form with the description as a "contains" condition, its payee as the name, and money in or out set.

### BUG-021: An earlier reconciliation's report changes after later ones

Severity: S2
Found: 2026-12-03 (M6).
Steps: reconcile January with a cheque left outstanding; reconcile February, ticking that cheque; enter a new line dated in January; open January's report.
Expected: January's report shows what was outstanding when January was finished: the cheque, and nothing entered afterwards.
Actual: the cheque is gone from "Not yet cleared" (it's reconciled now), and the line entered later shows up instead. The report is the record you'd hand an accountant, and it silently rewrote itself; there's no workaround.
Evidence: unit `reconcile.test.ts` "BUG-021" (fails on 4d5276f, passes after the fix).
Status: fixed in b9859f7. Outstanding lines are now those in the books when it was finished, dated on or before the statement, not reconciled before it; lines a later reconciliation cleared still count.

### BUG-022: Long account names push the S10 account cards off a phone screen

Severity: S3
Found: 2026-12-03 (M6).
Steps: add a bank account with a 60-character name, open Reconcile at 390px.
Expected: the name is cut short with an ellipsis; the card fits.
Actual: every card in "Your accounts" grows to the long name's width; dates and balances fall off the right edge and the page scrolls sideways.
Evidence: e2e F10-E6.
Status: fixed in b9859f7 (grid items can shrink, so the name truncates).

### BUG-023: The date inside a status pill fails colour contrast

Severity: S3
Found: 2026-12-03 (M6), but the pill dates from M4 (Expenses "Overdue · due …" uses it too).
Steps: open Reconciliation history at 1440px (the Status column shows), run axe.
Expected: no contrast failures.
Actual: "serious color-contrast" on the faded "· date" part of each pill. The 390px scans missed it because the column is hidden there.
Evidence: e2e F10-N3 (axe at 1440px as a reports-only member).
Status: fixed in b9859f7 (no fading; normal weight sets it apart instead).

### BUG-024: A ledger link with an unknown account shows an empty report

Severity: S4
Found: 2026-12-03 (M6).
Steps: open `/reports/general-ledger?account=` with an id that isn't one of your accounts (an old bookmark, a deleted account, someone else's link).
Expected: the whole general ledger.
Actual: an empty "No entries in this period", which reads as if the books are empty.
Evidence: e2e F11-N4, unit `report-detail.test.ts` "general ledger links".
Status: fixed in b9859f7.

### BUG-025: A document's lines change places in the general ledger

Severity: S4
Found: 2026-12-04 (/replica-diff, pixel regression of S40-general-ledger against the post-M6 set).
Steps: enter an invoice with two or more lines to the same account, then open the general ledger for that day, twice on fresh data (or compare screenshots from two runs).
Expected: the lines in the order they were typed, with the same running balance each time.
Actual: lines of one document were sorted by their random ledger id, so they came out in a different order from run to run and the running balance between them changed. Totals were always right.
Evidence: `diffs/regress-EDIT-S40-general-ledger.png` (invoice 1008's two lines swapped); unit `report-detail.test.ts` "lists one document's lines in the order they were typed" failed 3 of 3 before the fix.
Status: fixed in b572622.

### BUG-026: Editing a bank-line deposit could swap its categories for payments

Severity: S2
Found: 2026-12-04 (/replica-build, while adding money-in editing; reasoning from the code, then reproduced by a unit test).
Steps: file a money-in bank line as a deposit to a category (say $12.00 of interest to Interest income). Have a $12.00 customer payment waiting in Payments to deposit. Open the deposit, choose Edit, tick the payment, then Save changes.
Expected: a deposit filed from a bank line is split by category, so it's edited by category; the payment list doesn't apply.
Actual: the save went through. The interest-income credit was replaced by the payment's, so income was understated by $12.00 and the payment showed as deposited. Nothing warned, because the total and account matched the bank line.
Evidence: unit `journal-edit.test.ts` "a bank deposit split by category" failed ("promise resolved instead of rejecting") with the guard removed, and passes with it.
Status: fixed in 3271899. The deposit editor refuses deposits with category lines; their Edit opens the category form (money in) instead.

### BUG-027: Two edits of one transaction: the later save silently undoes the earlier one

Severity: S2 (a saved change is lost without anyone being told; nothing in the books goes out of balance)
Found: 2026-12-04 (/replica-test, edge "two tabs" on edit after saving).
Steps: save a transfer with memo "first memo". Open its edit form in two tabs. In tab one change the memo to "from tab one" and save. In tab two change the amount to 30.00 and save.
Expected: tab two is told the transfer changed since it was opened, and nothing is saved.
Actual: tab two saved. The transfer became $30.00 with memo "first memo"; tab one's saved memo was gone and neither tab said so. The same applied to every edit form (no form sent back the version it opened, though the table has a version column for it), and to Back then Save changes again.
Evidence: e2e EDIT-X1 and EDIT-X5 failed (the second tab landed on "Transfer saved" showing $30.00 and "first memo"); unit `journal-edit.test.ts` "a save from an out-of-date form is refused".
Status: fixed in 5b79516. Every edit form sends the version it opened; all ten edit services refuse a save over a newer version with "This changed since you opened it... Nothing was saved."

### BUG-028: On a phone, the journal entry table cuts an amount off mid-number

- Severity: S4
- Flow / case: edit a journal entry at 390px (also new entries with a long account name)
- Screen: S35
- Build: 6817133  Browser / device: Edge, 390px

Steps
1. At 390px wide, open a saved journal entry whose first line is "1450 Prepaid expenses" for $1,200.00.
2. Click Edit.

Expected: every amount on screen reads whole, or the table makes it plain that it scrolls sideways.
Actual: the table scrolls inside its own box (it's 48rem wide). The longer account name pushes the Debit box to the box's right edge, so it shows "1,200." with the rest hidden, and the Credit column is out of sight with no cue that it's there. Scrolling the table shows it all, so nothing is lost.
Evidence: `clone-screens/S35-edit-390.png` (from the screenshot run at 3271899); `S35-390.png`, with empty lines, shows the same layout without a value to cut.
Suspected cause: the journal lines use the desktop table at every width; the purchase form's category lines stack on a phone instead.
Status: open. Fix: stack each line (account, then debit and credit side by side, then description and name) below the `sm` breakpoint, with a 390px test that reads the whole amount.

### BUG-029: A draft invoice shows as owed on the A/R aging report

- Severity: S2
- Flow / case: drafts / SF-E6
- Screen: S40 (A/R aging)
- Build: c42310a  Browser / device: Edge, 1440px (and the unit test)

Steps
1. Save an invoice for $350 as a draft.
2. Open Reports > A/R aging.

Expected: the draft isn't there; nothing is owed until it's finished.
Actual: it's listed as $350 open. Every other money figure (balances, open invoices, the dashboard) uses the invoice's balance, which is 0 for a draft; aging works it out from the total less payments, so the draft counted in full and the report disagreed with the balance sheet.
Evidence: test "BUG-029: the A/R aging report leaves out drafts" (expected 0, got 35000).
Status: fixed in 72f22cc (aging leaves out drafts); finishing the draft brings it in, as the test checks.

### BUG-030: A long unbroken description makes the PDF take minutes

- Severity: S2
- Flow / case: F04 invoice PDF and email / PDF edges
- Screen: S21, S22
- Build: c42310a  Browser / device: unit test (server side)

Steps
1. Save an invoice whose line description is 4,000 characters with no spaces (a pasted link, a code).
2. Download its PDF, or send it.

Expected: the PDF in about a second.
Actual: 1,000 characters took 9.6 s, 2,000 took 75 s, 4,000 more than 10 minutes, so the download and the email time out and the server is busy all that time. Wrapping cut the word one character at a time and measured each try, and with the new embedded fonts every measurement lays the text out again.
Evidence: test "BUG-030: a 4,000-character unbroken description renders in seconds" (worker timed out before the fix).
Status: fixed in 72f22cc. Widths are measured once per character or emoji sequence and cached, and a long word is cut in one pass: 4,000 characters now take well under a second, and an invoice of 500 lines of 4,000 characters (about 800 pages) about 10 s.

### BUG-031: Text after a joined emoji (a family, a flag) starts a little too far right in the PDF

- Severity: S4
- Flow / case: PDF edges
- Screen: PDF
- Build: 72f22cc  Browser / device: PDF viewer

Steps
1. Put "👨‍👩‍👧 end" in a line description and download the PDF.

Expected: one space between the emoji and "end".
Actual: a gap of about four spaces. The emoji font joins the three people into one glyph, but the joiner characters still count towards the width pdf-lib advances by. Single emoji and skin tones are fine.
Evidence: scratchpad sample PDF rendered during this run.
Status: open. Fix: advance by the laid-out glyph widths, not the character count, for the emoji font.

### BUG-032: Long company or customer names run over the PDF's title and facts

- Severity: S3
- Flow / case: PDF edges (was on the to-check list as manual M-10)
- Screen: PDF
- Build: c42310a  Browser / device: PDF viewer

Steps
1. Give the company a 60-character name, or a customer a 60-character name with no spaces, or a 100-character street.
2. Download an invoice PDF.

Expected: they wrap inside their block.
Actual: the company name ran under "INVOICE" and off the page; the customer's name and street ran through Number, Date and Terms.
Evidence: test "BUG-032: long names and addresses in the header wrap inside their blocks" (company name ended at 860 pt on a 612 pt page).
Status: fixed in 748a40b (the header blocks wrap short of the right-hand column).

### BUG-033: The "Opening balance" product can't be edited

- Severity: S3
- Flow / case: AF-E8 (accounting finishing edges)
- Screen: S19 product form
- Build: fca37d8  Browser / device: any

Steps
1. Add a new customer with an amount owed (this makes the "Opening balance" product).
2. Open Products and services, then edit "Opening balance" and change its name.
3. Save.

Expected: it saves, and it keeps posting to Opening balance equity.
Actual: "Choose an income account". The form's income account list leaves out Opening balance equity, and the server takes only income accounts, so nothing about the product can be changed. Workaround: leave it as it is.
Evidence: unit test "the Opening balance product can be renamed (it keeps posting to Opening balance equity)" failed with "Choose an income account".
Status: fixed in 07ab398: an item may keep the income account it already has, and the edit form lists that account.

### BUG-034: A long file name loses its extension

- Severity: S3
- Flow / case: AT-E5 (attachments finishing edges)
- Screen: S52 Attachments, and every Attachments panel and form
- Build: cf6ab62  Browser / device: any (Edge 1440px used)

Steps
1. Open Attachments (Settings, Lists, Attachments).
2. Drop a PDF whose name is about 230 characters long, ending in ".pdf".
3. Download it. Then drop a spreadsheet (.csv) with a name that long.

Expected: the PDF is listed and downloads with its ".pdf" ending; the spreadsheet is accepted.
Actual: names were cut to their first 200 characters, ending and all. The PDF was listed and downloaded with no extension, so the computer didn't know how to open it. The spreadsheet uploaded and was then refused as "isn't supported", because spreadsheets are recognised partly by their ending. Workaround: rename the file shorter. The fault predates this build, but drop zones on every form made it easier to hit.
Evidence: unit tests "a name over the limit is shortened in the middle and keeps its extension" and "a spreadsheet with a 230-character name is accepted" failed; e2e AT-E5 failed.
Status: fixed in 580c8c7: a name over 200 characters is cut before its extension.

### BUG-035: Junk sent to the upload addresses gets a server error or the wrong message

- Severity: S4
- Flow / case: AT-N1 (attachments finishing edges)
- Screen: none (upload addresses, not reachable from the pages)
- Build: cf6ab62  Browser / device: any

Steps
1. Signed in, POST `null` as the body to `/api/attachments/<any id>/finish` from the app's own origin.
2. POST `{"name":"a.pdf","size":1e20}` to `/api/attachments/start`.

Expected: both refused with a 400 and a plain reason ("larger than 25 MB" for the second).
Actual: the first answered 500 and logged a TypeError; the second said "That file is empty". The app's own pages never send either.
Evidence: e2e AT-N1 failed (500); unit test "too big to count says too large" failed.
Status: fixed in 580c8c7.

### BUG-036: Deleting an account leaves its uploaded files in storage

- Severity: S2 (account deletion is a promise to the user and a store requirement; nothing in the app could reach the files afterwards, but they still existed)
- Flow / case: AUTH account deletion
- Screen: Account → Delete account
- Build: 700c291  Browser / device: any (server side)

Steps
1. Sign up, set up books, attach a receipt to anything.
2. Delete the account.
3. Look in storage (`.data/files` locally, the bucket in production).

Expected: the receipt is gone with the account.
Actual: the database rows were deleted by the cascade, but the file stayed in storage with nothing pointing to it. The daily cleanup only sweeps unfinished uploads, so it would never be removed.
Evidence: unit test "deletes the account's uploaded files from storage, not just their rows (BUG-036)" failed: the file was still readable after deletion.
Status: fixed in fc46f4c. The paths are read in the same database transaction that deletes the rows, and the files are removed after it commits. If storage refuses a delete, the count (no names) is logged. A leftover then needs removing by hand: Supabase's delete call doesn't report per-file failures, so no retry queue was built.

## To check (suspected, not reproduced)

- Daylight saving around midnight in Chicago (manual M-7). Date helpers build local dates, so likely fine.
- Slow network / offline behaviour of Save (manual M-6). Double clicks were safe in every test.
- A real screen reader pass (M-5): axe is clean, but axe doesn't catch announcement order.
- Reconcile: ticking two lines quickly and having the first save fail puts the screen back to before the first tick, briefly un-showing the second (it is saved; a refresh shows it).
- Aging dates credit applications by the credit's own date, so a credit applied later counts as applied early on an aging run in between. Customer overpayments (money not applied to any invoice) aren't on A/R aging.
- Cash-basis P&L: journal entries that touch A/R or A/P are left out entirely, and applied credits aren't re-timed (said in the footnote). Compare with an accountant's cash-basis numbers on real books.
- Drill-down from a cash-basis P&L opens the general ledger, which is always as posted (accrual), so the amounts differ from the row clicked. The footnote says so; a cash-basis transaction list would be better.
- Undo is limited to admins and accountants; QuickBooks limits it to accountants. Decide which you want.
- Invoice email rate limit counts sends, not recipients (100 sends × up to 5 addresses an hour). Fine for real use; tighten if abuse shows up.
- Sign-in rate limit by IP (30 per 15 min) would also hit people behind one office NAT. Not a bug yet; revisit with 2FA.
- Rate limits trust `x-forwarded-for`. Behind Vercel that header is set by the platform; anywhere else a client could send its own and dodge the per-IP limits. Check on the real host before launch.
- Removing a file from one transaction (it stays on the Attachments page) isn't in the audit log; deleting it is.
- Typing into a picker within one frame of opening it (before focus reaches its search box) sends the keys to the closed button, where a space reopens or closes it. Seen only with automated typing (F08-E9 first runs); a person can't type that fast.
- Attaching a file to a void transaction through the upload address (not the page, which hides it) is allowed. Harmless, but could be refused.
- Supabase Storage driver is untested against a live bucket (needs your keys): manual M-11. The sign and range-read request shapes are unit-tested against its public REST API; the browser's PUT to the signed URL needs the bucket's CORS to allow your app's domain.
- A file dropped on a page in the instant before the page is wired up (just after it appears) is ignored, with no message. Seen only under a full test run's load, when tests drop files within milliseconds of a page appearing; a person can't. The tests now wait for the page to settle.
- A file name made only of dots (`..`), sent through the upload address (browsers don't produce one), is kept as `..`. Harmless: files are stored by id, not by name.
- Files left on a form that's never saved stay on the Attachments page, unattached, until deleted there (by design, said on the form's help text). Uploads that never finish are swept after a day.
- Bank statements go through a server action with a 4 MB body limit (raised from 1 MB). On Vercel the 4.5 MB request cap still applies; a 3 MB file is fine, but check on the real host.
- Your own banks' files (manual M-13). The parsers are tested on synthetic CSV, SGML OFX and XML OFX; real banks have quirks (extra header lines above the columns, a trailing balance row, "DR"/"CR" columns). A file with summary lines above the header is likely to need its rows skipped by hand.
- A bank line can be matched to a transaction dated up to 120 days away (the picker shows 60). Generous on purpose for slow-clearing checks; QuickBooks narrows it by default.
- Audit log rows written in the same second come back in a different order on each load (seen as a screenshot diff, S46). Harmless, but the list should break ties by insertion order.
- Suggestions aren't refreshed when you enter a transaction by hand after the line was imported: the line keeps "Not categorized" until a rule is saved or "Find a match" is opened (which does find it). Not a bug yet; a refresh on page load would cost a query per line.

- A draft invoice for a customer who is later made inactive: the customer can be made inactive (a draft isn't owed), and the edit form's customer picker lists active customers only. Not tried by hand.
- PDF drawing costs about a tenth of a millisecond per change of font, so text that alternates emoji and letters on every character for a million characters takes about 40 s. No real invoice does that; a cap on emoji per line would bound it.
- A term name longer than about 20 characters would run into the "Terms" label in the PDF's facts block (term names are short in practice).

- The "Opening balance" product is in the invoice form's product list, so it can be added to a new invoice by hand, which posts to Opening balance equity, not income. That might be wanted (catching up old balances later) or a mistake. Decide whether to hide it from new invoices.
- Editing a two-line journal entry in the register whose line had no description (the register shows the entry's memo instead) copies that memo onto the line when saved. Harmless, but the line then has a description it didn't have.
- A row whose payee is an employee shows "No name" in the edit panel (the picker lists vendors and customers); the employee is kept unless another name is picked.

## Checked and fine

- Attachments finishing (2026-12-04): Save and new puts the files on the first transaction and the fresh form starts empty; a refused save keeps the files on the form; Save while a file is uploading waits with a message; a file taken off the form is deleted, not left on the Attachments page; another company's upload ids are ignored when saving; finishing an upload twice, or with someone else's id, is refused; a signed-out upload says so instead of failing on the sign-in redirect; an 8 MB scan goes straight to storage in one PUT; reports-only users see files but can't add or remove them.

- Register in place (2026-12-04): Enter on a picker option doesn't reopen the picker or submit the row. A first keyboard-only run seemed to show it reopening, but the test typed before the search box had focus (the same timing as the to-check item above); with the test waiting for focus it passes every time, and the invoice form's picker behaves the same.
- Opening balances and the cash-basis P&L: paying an opening invoice isn't counted as income on either basis (the line posts to equity).

- Drafts in banking: a bank line is never suggested or matched to a draft (matches need an open balance, and a draft's is 0). Read in the code, and the payment form test (SF-E6) shows a draft isn't open.
- Drafts and the customer link: a draft can't be sent, so it never gets one; the link lookup also refuses drafts.
- Exempt customers through the quick "Add customer" on the invoice form: saved as taxable, as they should be.

- F02-E5 (back and reload after filing a bank line), the intermittent failure seen in three full runs on 2026-12-03 and 12-04: a test problem, not the app. `edit-purchases.spec.ts` (EDIT-E series) leaves an open $9.00 bill; F02-E5's bank line was also $9.00, so when the purchase tests ran first the line rightly opened as "Find a match" on that bill, with no Category field to pick. Alone it passed because no such bill existed. Reproduced every time by running the two specs in order with one worker. Fix: the five tests that file a line as an expense now press "Add as an expense" first (`openAsExpense`), so another test's bills can't change what they do.

M5: two tabs filing one line, double Add, double Import, back and reload after filing, void from the expense page releasing the line, closed-period lines and auto-add rules, filing after sign-out, junk and foreign ids in the address, 60-character unbroken emoji descriptions on phones, re-imported files, CSV then OFX of the same lines, identical lines on one day, European files, card files with positive charges, card-charge matching, another company's lines, rules and accounts. M4: two tabs paying one bill, double Save payments, back and reload after paying, a bill or credit voided in another tab, payment dated before the bill, closed-period bills, another company's vendor, bill, files and upload, cross-site upload, disguised and oversized files, upload after sign-out, 60-character unbroken names on phones, accented and emoji payees, reports after purchases. Double submits (sign-up, setup, invoice, payment), two tabs overpaying one invoice, invoice number collision, huge amounts, open redirects through `?next=`, unsigned and replayed webhooks, cron without its secret, a second user opening the first user's links, a browser 14 hours ahead. M3: double Send, double Save on customers and receipts, two tabs depositing one receipt, paying an invoice voided in another tab, editing below the paid amount, void deposit and void credit memo releasing what they held, emoji through view, customer view and PDF, junk filter URLs, another company's PDF and edit links, Send after the session ended.
