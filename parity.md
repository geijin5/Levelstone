# Parity

Ledger (working name) against QuickBooks Online. Measured 2026-12-03 by /replica-diff at commit 5aff0c3, after M6 (reconcile and reports) and its test pass.

Previous runs: 19.9 after M1, 29.4 after M2, 37.7 after M3, 45.1 after M4, 53.5 after M5.

## Verdict: not shippable

**Overall 63.8 / 100.** This is the feature score alone. There's still no layout score (see below).

- **Must-haves:** 37 of 46 done, the other 9 partly done, none left unstarted. Any must-have that isn't done means not shippable.
- **Bugs:** none open. `bugs.md` lists 24 found and 24 fixed: 2 S2, 15 S3, 7 S4. M6 testing found 4:
  - BUG-021 (S2): an old reconciliation report rewrote itself after later reconciliations.
  - BUG-022 (S3): long names overflowed the S10 cards on a phone.
  - BUG-023 (S3): a contrast failure in the status pill, there since M4.
  - BUG-024 (S4): a ledger link with an unknown account showed an empty report.
- **Tests:** all pass.
  - 232 browser tests, in Edge at 1440px and 390px wide, now including reports-only and standard members. Every screen gets an axe scan, and any console or server error fails the test.
  - 146 unit tests.
  - One keyboard test (F08-E9) failed once in the full run. The cause was the test typing faster than the vendor list could close, not the app. It's fixed and passed 10 times in a row.
- **In plain terms:** the month-end routine now works.
  - Upload the month, file the lines, then reconcile against the statement. Lines already matched come ticked.
  - Hand your accountant the reconciliation report, the P&L on either basis, the balance sheet, the general ledger, the trial balance and both agings. Each exports to CSV and prints to PDF.
  - What keeps it from shipping now is nine half-finished must-haves. Most of them are editing documents after saving, and finishing touches on sales.

## Feature score

**How it's scored:**
- Weights are must 3, should 2, could 1. A partly done feature counts half.
- The 12 `skip` rows (payroll, banking licence, Intuit's own data and partners) are left out.

| area | score | features | since M5 |
| --- | ---: | ---: | --- |
| onboarding | 100.0 | 2 | — |
| banking | 86.1 | 14 | +36.1 (reconcile, report and history, save and resume, undo, adjustment) |
| accounting | 81.1 | 13 | — |
| expenses | 75.0 | 8 | — |
| reports | 69.6 | 10 | +42.3 (GL, transaction detail, trial balance, aging, cash basis, drill-down, export) |
| sales | 61.2 | 23 | — |
| dashboard | 33.3 | 2 | — |
| navigation | 25.0 | 2 | — |
| settings | 20.0 | 6 | — |
| taxes | 12.5 | 4 | — |
| mobile | 0.0 | 5 | — |
| inventory, time, projects | 0.0 | 5 | (could-haves) |

Banking stops at 86 because of the live bank connection, receipt capture, and the warning when a reconciled transaction is opened (that one is half done: changes are refused on save). The trial balance is a new `could` row, built alongside the ledger.

### Must-haves not done (9), all partly done, in build order

- **Accounting:**
  - Only invoices can be edited after saving. Everything else is voided and entered again.
  - The account register has no edit-in-place row.
  - Customer and vendor opening balances have to be entered as open invoices and bills.
  - There's one starter chart of accounts, not one per industry.
- **Expenses:**
  - A saved bill can't be edited.
  - Files can't be attached on sales forms, and files over 4.5 MB need direct uploads on Vercel.
- **Sales:**
  - Invoices have no draft status.
  - Customers can't be marked tax-exempt.
  - The invoice PDF prints emoji and non-Latin text as "?".

Should-haves and could-haves still missing: 27. They're listed in `features.csv` and in the output of `python parity.py features.csv`.

## Layout score: not measured

`replica/screens/` still holds only its README. With nothing of the original to compare against, there's no layout score. To get one:
1. Take screenshots by hand of the original's public pages (app store screenshots, help-article images) or of your own account. Don't script or scrape them.
2. Use 1440×900 and 390×844.
3. Name them by screen ID (`S11.png`, `S11-390.png`).
4. Run /replica-diff again.

S11 (the reconcile workspace) and S40 (a report) are now the most useful to capture.

**Clone regression.** `clone-screens/` now holds 64 screens and states, each at two widths. M6 added 13:
- S10, S11, the S11 finish dialog, S12 and the S12 report.
- Five more S40 reports: general ledger, trial balance, A/R aging, A/P aging detail, and the cash-basis P&L.

I compared every older shot against the set from after M5, pixel by pixel:
- **S39 and S40 (87 to 98.6).** These changed on purpose. More reports are built, and the report page has new options, export and print, and links on account rows. S40 at 390px is 13% taller because of the options row. Diff: `diffs/regress-M6-S40-390.png`.
- **S32 expenses list (98.6) and S21 view at 390px (99.9).** The date inside the status pill (BUG-023) moved the status column about a pixel. The data is the same. Diff: `diffs/regress-M6-S32-list.png`.
- **S46 audit log (88.5 at 390px).** The same ordering shuffle as last time: rows written in the same second come back in a different order. Still on the to-check list. Diff: `diffs/regress-M6-S46-390.png`.
- **The stub page.** The stub shot now uses another unbuilt page, since `/reconcile` is real.
- Everything else scored 100.

## Behaviour differences, by built flow

Click counts for the original are approximate, from the recon map's walkthroughs. The M5 rows are new; the rest carry over.

| flow | original does | clone does | fix or keep |
| --- | --- | --- | --- |
| S07 upload | ~6 clicks: Upload, pick file, pick account, map columns, review, import | 4: account, file, Next, Import. Columns are guessed (header names, which columns hold money, the date order, comma cents, card signs) and shown as a live preview of what will come in | keep |
| S07 duplicates | skips lines already downloaded | skips them across files and formats: CSV then OFX of the same month adds nothing, while two identical $5 coffees on one day are both kept; the result says how many were skipped | keep |
| F02 accept a suggestion | 1 click (Confirm on the row) | 2: the row's button opens the line with the suggestion filled in, then Add or Match. Selecting many and pressing "Accept suggestions" files them all in 2 | fix: make the row button file it directly, with an undo toast |
| F02 categorize | 3 clicks: expand, pick category, Confirm | 4: Review, open the picker, choose, Add. Payee, splits and memo are optional | keep |
| F02 match | Match picks from candidates; can create the payment for an invoice | the same, plus several transactions that add up to one line (a deposit of three payments); matching an open invoice or bill records the payment, and Undo removes it | keep |
| F02 transfers | user picks "Transfer" and the account | picking a bank or card account as the category records a transfer and files the other account's line too; suggested from either side | keep |
| F02 voids elsewhere | a voided transaction leaves its bank line matched to nothing until noticed | the line goes back to For review automatically | keep |
| F02 manual entry later | a transaction entered after the download is offered as a match | the same in "Find a match", but the row isn't re-suggested until opened | fix later (refresh suggestions on load) |
| F03 rule from a line | ~5 clicks: row, Create rule, fill, Save | 5: open the line, Make a rule (words and direction filled in), pick a category, Create | keep |
| F03 rules | conditions, priority, auto-confirm | the same, plus percent splits and exclude rules. An auto-add rule hitting a closed period leaves a suggestion instead of failing the upload. Saving a rule re-runs it on waiting lines | keep |
| F10 reconcile | 4 clicks to start, then one per line not ticked automatically | 4 to start (account, date, balance, Start). Lines already matched in the bank feed come ticked, each tick saves as it's made, Finish is one click when balanced | keep |
| F10 a difference left | finish anyway and an adjustment is posted | the same, against "Reconciliation differences", dated on the statement; asks for the closing password in a closed period | keep |
| F10 save for later | Save for later, resume from the start screen | the same, plus Discard; the start screen shows the resume link on every account card | keep |
| F10 undo | accountant users only, from history | admins and accountants, latest only; lines stay ticked, the adjustment stays | decide: QuickBooks is stricter (to-check list) |
| F10 editing a reconciled line | a warning when it's opened | refused on save with an explanation; no warning when the form opens | fix: add a "reconciled" notice on the view |
| F01 bank connection | connect through Intuit's feeds or an aggregator | file upload only | build later with your own aggregator contract (M7) |
| F08 bill and pay | ~10 clicks | ~8 to enter a bill, then 2 to pay it from the bill | keep |
| F08 pay bills | one payment per vendor; print checks | one per vendor, credits first, check numbers in sequence; no printing | build check printing later |
| F09 receipt | phone photo, read and matched to a bank line | desktop attach to a saved expense; no reading or matching | build (M7) |
| S32 expense | separate Expense, Check and Card charge forms | one form; the account decides, "Paid by check" adds a number. Card refunds now exist as card credits (from banking) | keep |
| F04 invoice | ~8 clicks to create and send | ~8; one copy per recipient | keep |
| F05 online pay | pay from the emailed invoice | view, PDF and Viewed status; no Pay button | build (M7, Stripe) |
| F06 payment and deposit | ~9 clicks | ~4 to record, ~3 to deposit; or match the bank line to the invoice and it's both | keep |
| F11 reports | drill-down, cash or accrual, export to Excel and PDF | 2 clicks to the P&L; basis switch (defaults to the company's method); account rows open their lines in the ledger; CSV export and print-to-PDF | keep; consider a real PDF and .xlsx later |
| F11 drill from a cash-basis P&L | opens the transactions behind the cash amount | opens the ledger as posted (accrual), so amounts differ; the footnote says so | fix later (cash-basis transaction list) |
| F11 customized and saved reports | columns by month, compare years, save | not built | build later |
| F13 close the books | closing date and password | the same, asked inline on every form and on bank lines | keep |
| sessions | stays signed in; 2-step verification | 30-day session, sign out everywhere; no 2FA | build 2FA before bank connections |

## Top five to build next

1. **Edit after saving** for bills, expenses, checks, card charges, payments, bill payments, sales receipts and deposits. Each reposts through the engine invoices already use. This finishes 2 partly done must-haves: void and redo goes away, and saved bills become editable. It also needs to respect reconciled lines and closed periods.
2. **Sales finishing:**
   - Invoice drafts that stay out of the books until saved for real.
   - Tax-exempt customers.
   - An embedded open font (Noto Sans, OFL) in the PDF, so accents beyond Latin-1, other scripts and emoji print.
   This finishes 3 sales must-haves.
3. **Accounting finishing:**
   - An edit-in-place row on the account register.
   - Opening balances for customers and vendors (an "open balance" entry that becomes an open invoice or bill).
   - A starter chart per industry, chosen at setup.
   This finishes 3 must-haves.
4. **Attachments everywhere:** on sales forms, and while a form is still being filled in. Add signed direct uploads to your storage bucket, so files over 4.5 MB work on Vercel. This finishes the last expenses must-have.
5. **Small wins on the busiest screens:**
   - Accept a bank suggestion in one click from the row, with an undo toast.
   - Show a "reconciled" notice when a reconciled transaction is opened.
   One closes the only place where banking takes more clicks than the original; the other finishes a half-done should-have.

After these the must-haves are done, and the shippable bar becomes: feature score 80 or more, no open S1 or S2. Getting from about 70 to 80 means the should-haves: sales tax (M5 in the original plan, still blocked), the live bank connection through your own Plaid account, receipt capture, and recurring invoices.

## Next

Run `/replica-build` for M7: edit after saving, then the sales and accounting finishing items. Run `/replica-entrepreneur` once the must-haves are in.
