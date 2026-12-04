# Parity

Ledger (working name) against QuickBooks Online. Measured 2026-12-04 by /replica-diff at commit 361710f, after edit after saving (top-five item 1 from the M6 run).

Previous runs: 19.9 after M1, 29.4 after M2, 37.7 after M3, 45.1 after M4, 53.5 after M5, 63.8 after M6.

## Verdict: not shippable

**Overall 64.5 / 100.** That's the feature score alone. There's still no layout score (see below).

- **Must-haves:** 38 of 46 are done. The other 8 are partly done, and none are unstarted.
- **Bugs:** none open. `bugs.md` lists 25 found and 25 fixed: 2 S2, 15 S3, 8 S4. This run found one:
  - **BUG-025 (S4).** In the general ledger, two lines of one document could swap places from run to run, so the running balance between them changed. Totals were always right.
  - The pixel regression caught it. The fix is in b572622, and a unit test now enters eight lines and checks their order.
- **F02-E5 is solved, and it was the test, not the app.** It's the bank test that failed in three full runs and passed alone.
  - A purchases test added today leaves an open $9.00 bill. F02-E5's bank line was also $9.00, so the app rightly offered it as a payment on that bill.
  - Running the two specs in order reproduced it every time.
  - The five tests that file a line as an expense now choose "Add as an expense" first.
- **Tests:**
  - 168 unit tests pass.
  - The browser suite: 246 of 247 passed in the full run, in Edge at 1440px and 390px. The one failure was F02-E5. After the fix, the two specs that clashed pass 29 of 29 run together in order. I didn't re-run the whole browser suite after the fix.
- **In plain terms:** every sales and purchase document can now be opened and corrected after saving:
  - invoices, sales receipts, credit memos, payments and deposits;
  - bills, expenses, checks, card charges, vendor credits and bill payments.
  The books, balances and links follow. Reconciled, deposited and bank-matched documents keep what they must, and the form says why. Only journal entries, transfers and card credits still have to be voided and entered again.

## Feature score

**How it's scored:**
- Weights are must 3, should 2, could 1. A partly done feature counts half.
- The 12 `skip` rows (payroll, banking licence, Intuit's own data and partners) are left out.

| area | score | features | since M6 |
| --- | ---: | ---: | --- |
| onboarding | 100.0 | 2 | — |
| banking | 86.1 | 14 | — |
| expenses | 82.5 | 8 | +7.5 (bill entry done: saved bills can be edited) |
| accounting | 81.1 | 13 | — (void and delete is still partly done; see below) |
| reports | 69.6 | 10 | — |
| sales | 61.2 | 23 | — (sales receipts and credit memos were already counted as built; editing them finished their notes, not their rows) |
| dashboard | 33.3 | 2 | — |
| navigation | 25.0 | 2 | — |
| settings | 20.0 | 6 | — |
| taxes | 12.5 | 4 | — |
| mobile | 0.0 | 5 | — |
| inventory, time, projects | 0.0 | 5 | (could-haves) |

**Why so little movement for so much work:** edit after saving touched 11 document types, but most of that work sits inside one must-have row, "void and delete transactions". That row stays partly done until journal entries, transfers and card credits can be edited too. Bill entry is the one row this work finished.

### Must-haves not done (8), all partly done, in build order

- **Accounting:**
  - Journal entries, transfers and card credits can't be edited after saving.
  - The account register has no edit-in-place row.
  - Customer and vendor opening balances have to be entered as open invoices and bills.
  - There's one starter chart of accounts, not one per industry.
- **Expenses:**
  - Files can't be attached on sales forms.
  - Files over 4.5 MB need direct uploads on Vercel.
- **Sales:**
  - Invoices have no draft status.
  - Customers can't be marked tax-exempt.
  - The invoice PDF prints emoji and non-Latin text as "?".

27 should-haves and could-haves are still missing. They're listed in `features.csv` and in the output of `python parity.py features.csv`.

## Layout score: not measured

`replica/screens/` still holds only its README, so there's nothing of the original to compare against. To get a layout score, capture by hand the original's public pages or your own account. Don't script or scrape them. Use 1440×900 and 390×844, named by screen ID (`S11.png`, `S11-390.png`), then run /replica-diff again.

**Clone regression.** `clone-screens/` holds 130 shots across 36 screen IDs. This run added 8, the edit forms at both widths:
- S24-edit (payment)
- S30-edit (bill)
- S31-edit (bill payment)
- S32-edit (expense)

I compared every older shot with the post-M6 set (fc88000), pixel by pixel:

**Changed on purpose:**
- **S30 and S31 view pages (98.9 to 99.9):** they now have an Edit button. Diffs: `diffs/regress-EDIT-S30-view-390.png` and `diffs/regress-EDIT-S31-view-390.png`.
- **S21 edit (99.4):** the invoice edit form's button now reads "Save changes". Diff: `diffs/regress-EDIT-S21-edit-390.png`.

**Not on purpose:**
- **S40 general ledger (99.7):** two lines of invoice 1008 swapped places. This was BUG-025, now fixed. Diff: `diffs/regress-EDIT-S40-general-ledger.png`.
- **S46 audit log (92.0 at 390px):** the known shuffle of rows saved in the same second. It's still on the to-check list.

**Everything else** matched to 100. Today's retake also moves every date by a day, so I compared it with yesterday's set only to look for anything bigger than that. Nothing else turned up.

## Behaviour differences, by built flow

Click counts for the original are approximate, from the recon map's walkthroughs. The edit-after-saving rows are new; the rest carry over.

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
| F10 editing a reconciled line | a warning when it's opened | the edit form says what stays fixed and why; the view page and the void action still only explain on save | fix: show the notice on the view too |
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
| S30 S32 S33 edit a saved purchase | edit any bill, expense, check, card charge or vendor credit; a warning on reconciled ones | the same form, "Save changes" reposts it; reconciled or bank-matched ones keep date, amount and account and say why in a notice; a bill with payments can't drop below what's paid | keep |
| S24 S31 edit a payment | change the amount or the invoices/bills it pays | the same; the old application comes off and the new one goes on in one step. A payment in a deposit, from a bank line or from card processing keeps its amount and account, with the reason shown | keep |
| S37 edit a deposit | add or remove payments | the same; removed payments go back to waiting for a deposit | keep |
| edit a journal entry, transfer or card credit | edit in place | void and enter again | build (last part of "void and delete") |
| F13 close the books | closing date and password | the same, asked inline on every form and on bank lines | keep |
| sessions | stays signed in; 2-step verification | 30-day session, sign out everywhere; no 2FA | build 2FA before bank connections |

## Top five to build next

1. **Finish "void and delete": edit journal entries, transfers and card credits.** This is small after this run: the same edit service, guards and form edit mode the other documents use. It finishes the accounting must-have this run nearly closed. While doing it, show the reconciled and deposited notice on the view page as well as the edit form, which finishes the half-done banking should-have.
2. **Sales finishing:**
   - Invoice drafts that stay out of the books until saved for real.
   - Tax-exempt customers.
   - An embedded open font (Noto Sans, OFL) in the PDF, so accents beyond Latin-1, other scripts and emoji print.
   This finishes 3 sales must-haves.
3. **Accounting finishing:**
   - An edit-in-place row on the account register. It can now reuse the edit services from this run.
   - Opening balances for customers and vendors: an "open balance" entry that becomes an open invoice or bill.
   - A starter chart per industry, chosen at setup.
   This finishes 3 must-haves.
4. **Attachments everywhere:**
   - Attach files on sales forms, and while a form is still being filled in.
   - Signed direct uploads to your storage bucket, so files over 4.5 MB work on Vercel.
   This finishes the last expenses must-have.
5. **Accept a bank suggestion in one click** from the row, with an undo toast. This is the only place banking still takes more clicks than the original.

Once 1 to 4 are done, all 46 must-haves are done and the score should be about 72. The shippable bar is then a feature score of 80 or more with no open S1 or S2. Getting there means the should-haves: sales tax, the live bank connection through your own Plaid account, receipt capture, recurring invoices, and estimates.

## Next

Run `/replica-build` for item 1 (journal entry, transfer and card credit editing), then the sales and accounting finishing items. Run `/replica-entrepreneur` once the must-haves are in.
