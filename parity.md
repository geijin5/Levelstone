# Parity

Ledger (working name) against QuickBooks Online. Measured 2026-12-03 by /replica-diff at commit facf807, after M5 (banking from files) and its test pass.

Previous runs: 19.9 after M1, 29.4 after M2, 37.7 after M3, 45.1 after M4.

## Verdict: not shippable

**Overall 53.5 / 100.** This is the feature score alone. There's still no layout score (see below).

- **Must-haves:** 31 of 46 done, 11 more partly done, 4 not started. Any must-have that isn't done means not shippable.
- **Bugs:** none open. `bugs.md` lists 20 found and 20 fixed: 1 S2, 13 S3, 6 S4. M5 testing found 3, all S3: amount search, the transfer suggestion, and making a rule from a line.
- **Tests:** all pass.
  - 208 browser tests, in Edge at 1440px and 390px wide. Every screen gets an axe accessibility scan, and any console error or server error fails the test.
  - 127 unit tests.
- **In plain terms:** the daily bank routine now works.
  - Download a statement from your bank and upload it. Each line waits in For review until you file it.
  - Filing a line means adding it as an expense, deposit, card charge or refund, or transfer (split if needed), or matching it to something already in the books.
  - Rules and suggestions do most of the filing for repeat lines.
  - What's still missing is the month-end check that the books agree with the statement: reconciliation. It's the last banking must-have and the main reason the clone can't ship yet.

## Feature score

**How it's scored:**
- Weights are must 3, should 2, could 1. A partly done feature counts half.
- The 12 `skip` rows (payroll, banking licence, Intuit's own data and partners) are left out.

| area | score | features | since M4 |
| --- | ---: | ---: | --- |
| onboarding | 100.0 | 2 | — |
| accounting | 81.1 | 13 | — |
| expenses | 75.0 | 8 | — |
| sales | 61.2 | 23 | — |
| banking | 50.0 | 14 | +50.0 (import, review, match, dedupe, rules) |
| dashboard | 33.3 | 2 | — |
| reports | 27.3 | 9 | — |
| navigation | 25.0 | 2 | — |
| settings | 20.0 | 6 | — |
| taxes | 12.5 | 4 | — |
| mobile | 0.0 | 5 | — |
| inventory, time, projects | 0.0 | 5 | (could-haves) |

Banking stops at 50 because six should-haves are still missing: a live bank connection, receipt capture, and four reconciliation extras.

### Must-haves not done (15), in build order

**Not started (4)**
- **Banking:**
  - reconcile an account to its statement until the difference is zero (S10, S11, F10)
  - the reconciliation report and history (S12)
- **Reports:**
  - A/R and A/P aging
  - general ledger, and transaction detail by account

**Partly done (11)**
- **Accounting:**
  - The account register has no edit-in-place row.
  - Customer and vendor opening balances have to be entered as open invoices and bills.
  - There's one starter chart of accounts, not one per industry.
  - Only invoices can be edited after saving. Everything else is voided and entered again.
- **Expenses:**
  - A saved bill can't be edited.
  - Files can't be attached on sales forms, and files over 4.5 MB need direct uploads on Vercel.
- **Reports:**
  - The P&L is accrual only.
  - There's no drill-down or export.
- **Sales:**
  - Customers can't be marked tax-exempt.
  - The invoice PDF prints emoji and non-Latin text as "?".
  - Invoices have no draft status.

Should-haves and could-haves still missing: 32. They're listed in `features.csv` and in the output of `python parity.py features.csv`.

## Layout score: not measured

`replica/screens/` still holds only its README. With nothing of the original to compare against, there's no layout score. Feature parity is the number that matters. Layout is the lesser score, and colour is ignored either way.

To get one:
1. Take screenshots by hand of the original's public pages (app store screenshots, help-article images) or of your own account. Don't script or scrape them.
2. Use 1440×900 and 390×844.
3. Name them by screen ID (`S05.png`, `S05-390.png`).
4. Run /replica-diff again.

S05 (bank transactions), S07 (upload) and S08 (rules) are the most useful to capture, because they're where people coming from QuickBooks spend their time.

**Clone regression.** `clone-screens/` holds 51 screens and states, each at two widths. M5 added 7 of them: S05, S05 with a line open, S05 Categorized, S07, S07 column mapping, S08 and S08 new rule. I re-shot everything after the M5 test fixes and ran a pixel diff against the set from the build:
- Every screen scored 100 except two.
- **S05-open at 390px (99.9).** This is the new "Make a rule" link (BUG-020) showing up. Diff image: `diffs/regress-M5-S05-open-390.png`.
- **S46, the audit log (98.9 at 1440px, 92.8 at 390px).** No code changed here. The seed ran at a different minute, and rows written in the same second came back in a different order. That shuffle is a minor flaw, now on the to-check list: the log should break ties by insertion order. Diff image: `diffs/regress-M5-S46-390.png`.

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
| F10 reconcile | tick cleared lines until the difference is zero | not built | build (next) |
| F01 bank connection | connect through Intuit's feeds or an aggregator | file upload only | build later with your own aggregator contract (M7) |
| F08 bill and pay | ~10 clicks | ~8 to enter a bill, then 2 to pay it from the bill | keep |
| F08 pay bills | one payment per vendor; print checks | one per vendor, credits first, check numbers in sequence; no printing | build check printing later |
| F09 receipt | phone photo, read and matched to a bank line | desktop attach to a saved expense; no reading or matching | build (M7) |
| S32 expense | separate Expense, Check and Card charge forms | one form; the account decides, "Paid by check" adds a number. Card refunds now exist as card credits (from banking) | keep |
| F04 invoice | ~8 clicks to create and send | ~8; one copy per recipient | keep |
| F05 online pay | pay from the emailed invoice | view, PDF and Viewed status; no Pay button | build (M7, Stripe) |
| F06 payment and deposit | ~9 clicks | ~4 to record, ~3 to deposit; or match the bank line to the invoice and it's both | keep |
| F11 reports | drill-down, cash or accrual, export | 2 clicks to the P&L; date ranges only | build (M6) |
| F13 close the books | closing date and password | the same, asked inline on every form and on bank lines | keep |
| sessions | stays signed in; 2-step verification | 30-day session, sign out everywhere; no 2FA | build 2FA before bank connections |

## Top five to build next

1. **Reconcile, with its report and history** (S10, S11, S12, F10). Pick an account, enter the statement's ending balance and date, and tick cleared lines until the difference is zero. Lines already matched from imports come in ticked, which is where M5 pays off. Then a report, a history, and a warning before editing a reconciled line. This covers 2 of the 4 must-haves not started.
2. **General ledger, transaction detail, and A/R and A/P aging** (S40). These are the other 2 not-started must-haves. They're cheap now, because every transaction type posts to the same ledger.
3. **Cash basis, drill-down and CSV/PDF export on reports** (F11). This finishes the two partly done report must-haves.
4. **Edit after saving** for bills, expenses, payments and receipts. Each one reposts through the engine invoices already use, and voids that are only edits go away. This covers 2 partly done must-haves.
5. **Accept a suggestion in one click from the row**, with an undo toast. This closes the one place where M5 takes more clicks than the original, on the screen people use most.

After that, the partly done must-haves remain: attachments on sales forms and direct uploads, the register's edit-in-place row, opening balances for customers and vendors, industry charts, tax-exempt customers, invoice drafts, and a PDF font that covers every language.

## Next

Run `/replica-build` for M6: reconciliation, then the remaining reports. Run `/replica-entrepreneur` once the must-haves are in.
