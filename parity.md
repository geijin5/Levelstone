# Parity

Ledger (working name) against QuickBooks Online. Measured 2026-12-04 by /replica-diff at commit 6817133, after journal entry, transfer and money-in editing (top-five item 1 from the 64.5 run) and the /replica-test pass that followed.

Previous runs: 19.9 after M1, 29.4 after M2, 37.7 after M3, 45.1 after M4, 53.5 after M5, 63.8 after M6, 64.5 after edit after saving.

## Verdict: not shippable

**Overall 65.7 / 100** (+1.2). That's the feature score alone. There's still no layout score (see below).

- **Must-haves:** 39 of 46 are done. The other 7 are partly done, and none are unstarted.
- **Bugs:** one open, an S4. `bugs.md` lists 28 found and 27 fixed: 4 S2, 15 S3 and 9 S4.
  - BUG-026 (S2) and BUG-027 (S2) were found and fixed since the last run, by the build and by /replica-test.
  - **BUG-028 (S4, new, open).** On a phone, the journal entry table scrolls sideways inside its own box. The edit form cut "$1,200.00" to "1,200." at the box's edge, with no cue that there was more. Nothing is lost, but it reads as wrong. I spotted it in this run's new screenshots.
- **Tests:** 180 unit tests pass. The browser suite passed 260 of 260 in Edge at 1440px and 390px.
- **In plain terms:** every document in the books can now be opened and corrected after saving, journal entries and transfers included. Card credits and deposits that came from a bank line can be re-split by category, and their total stays tied to the bank. A reconciled document says so on its page before you click Edit. If two people edit the same document, the later save is refused instead of quietly undoing the earlier one.

## Feature score

**How it's scored:**
- Weights are must 3, should 2, could 1. A partly done feature counts half.
- The 12 `skip` rows (payroll, banking licence, Intuit's own data and partners) are left out.

| area | score | features | since 64.5 |
| --- | ---: | ---: | --- |
| onboarding | 100.0 | 2 | — |
| banking | 88.9 | 14 | +2.8 (reconciled transactions now warn on the view as well as the form) |
| accounting | 85.1 | 13 | +4.0 (void and delete is done: every type can be edited) |
| expenses | 82.5 | 8 | — |
| reports | 69.6 | 10 | — |
| sales | 61.2 | 23 | — |
| dashboard | 33.3 | 2 | — |
| navigation | 25.0 | 2 | — |
| settings | 20.0 | 6 | — |
| taxes | 12.5 | 4 | — |
| mobile | 0.0 | 5 | — |
| inventory, time, projects | 0.0 | 5 | (could-haves) |

### Must-haves not done (7), all partly done, in build order

- **Accounting:**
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

**Clone regression.** `clone-screens/` holds 138 shots across 36 screen IDs (of 54), plus sign-in and stub pages. The build added 8:
- S35-view and S35-edit (journal entry), at both widths
- S36-view and S36-edit (transfer), at both widths

I compared every older shot with the set from the last run (2f52b01), pixel by pixel. Diffs are in `diffs/regress-DIFF2-*.png`.

**Changed on purpose:**
- **S32 expense form at 390px (99.9):** the empty payee box now says "Choose a name" instead of "Choose a payee". The form is shared with money in, where the name can be a customer.

**Not on purpose:**
- **S46 audit log (96.6 at 1440px, 88.3 at 390px):** the rows differ because the screenshot run's data and timing changed. The layout is the same, and the page is the same height at 1440px.

**Everything else** matched to 100, apart from files re-encoded a byte or two larger or smaller.

**The new shots, by eye:** the view pages and the desktop edit forms are fine. The phone edit form for a journal entry is BUG-028.

## Behaviour differences, by built flow

Click counts for the original are approximate, from the recon map's walkthroughs. The edit and two-tab rows are new; the rest carry over.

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
| F10 editing a reconciled line | a warning when it's opened | a "Reconciled on <account>" notice on the view page of every document type, and the edit form says what stays fixed and why. Void still only explains when you confirm it | keep |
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
| S35 S36 edit a journal entry or transfer | edit in place | the same. A reconciled or bank-matched account's lines must keep their total, and the date stays if it's reconciled; the message names the account and the amount | keep |
| edit a card credit or bank-line deposit | edit in place | re-split by category; the total must still equal the bank line, and the message says what it must be | keep |
| two tabs edit one document | the later save wins | the later save is refused as out of date, and nothing is saved (BUG-027) | keep |
| S35 journal lines on a phone | — | the table scrolls sideways in its own box and can cut an amount mid-number (BUG-028) | fix: stack each line below `sm` |
| F13 close the books | closing date and password | the same, asked inline on every form and on bank lines | keep |
| sessions | stays signed in; 2-step verification | 30-day session, sign out everywhere; no 2FA | build 2FA before bank connections |

## Top five to build next

1. **Sales finishing:**
   - Invoice drafts that stay out of the books until saved for real.
   - Tax-exempt customers.
   - An embedded open font (Noto Sans, OFL) in the PDF, so accents beyond Latin-1, other scripts and emoji print.
   This finishes 3 sales must-haves.
2. **Accounting finishing:**
   - An edit-in-place row on the account register. It reuses the edit services and version check, which now cover every document type.
   - Opening balances for customers and vendors: an "open balance" entry that becomes an open invoice or bill.
   - A starter chart per industry, chosen at setup.
   This finishes 3 must-haves.
3. **Attachments everywhere:**
   - Attach files on sales forms, and while a form is still being filled in.
   - Signed direct uploads to your storage bucket, so files over 4.5 MB work on Vercel.
   This finishes the last expenses must-have.
4. **Accept a bank suggestion in one click** from the row, with an undo toast. This is the only place banking still takes more clicks than the original.
5. **Journal lines on a phone (BUG-028):** stack each line below the `sm` breakpoint, as the purchase form's category lines already do. It's small, and it closes the only open bug.

Once 1 to 3 are done, all 46 must-haves are done and the score should be about 72. The shippable bar is then a feature score of 80 or more with no open S1 or S2. Getting there means the should-haves: sales tax, the live bank connection through your own Plaid account, receipt capture, recurring invoices, and estimates.

## Next

Run `/replica-build` for item 1 (invoice drafts, tax-exempt customers and the PDF font), then the accounting and attachment items. Run `/replica-entrepreneur` once the must-haves are in.
