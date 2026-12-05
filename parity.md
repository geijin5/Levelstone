# Parity

Ledger (working name) against QuickBooks Online. Measured 2026-12-04 by /replica-diff at commit 9ec4735, after attachments finishing (files on every transaction and on forms not yet saved, direct uploads to storage) and the /replica-test pass that followed.

Previous runs: 19.9 after M1, 29.4 after M2, 37.7 after M3, 45.1 after M4, 53.5 after M5, 63.8 after M6, 64.5 and 65.7 after edit after saving, 67.7 after sales finishing, 69.8 after accounting finishing.

## Verdict: not shippable, but every must-have is done

**Overall 70.5 / 100** (+0.7). That's the feature score alone. There's still no layout score (see below).

- **Must-haves:** 46 of 46 are done. This is the first run with none missing.
- **Why still not shippable:** the bar is a feature score of 80 or more with no open S1 or S2. There are no open S1s or S2s, but the score is 9.5 points short. The gap is all should-haves: each is worth about 0.9 points, and finishing a partly done one about 0.46.
- **Bugs:** two open, both S4. `bugs.md` lists 35 found and 33 fixed: 6 S2, 18 S3 and 11 S4.
  - /replica-test found and fixed two in this work: a file name over 200 characters lost its extension (BUG-034, S3), and junk sent straight to the upload addresses got a server error (BUG-035, S4).
  - Open: BUG-028 (the journal table cuts an amount on a phone) and BUG-031 (a gap after joined emoji in the PDF).
- **Tests:** 224 unit tests pass. The browser suite passed 306 of 306 in Edge at 1440px and 390px.
- **In plain terms:** any transaction can carry its receipts, contracts and scans. Files dropped on a new form upload at once and are attached when you save. Big scans go straight to your storage bucket, so Vercel's 4.5 MB request limit doesn't stop them.

## Feature score

**How it's scored:**
- Weights are must 3, should 2, could 1. A partly done feature counts half.
- The 12 `skip` rows (payroll, banking licence, Intuit's own data and partners) are left out.

| area | score | features | since 69.8 |
| --- | ---: | ---: | --- |
| onboarding | 100.0 | 2 | — |
| accounting | 97.3 | 13 | — |
| banking | 88.9 | 14 | — |
| expenses | 90.0 | 8 | +7.5 (attaching files is done) |
| reports | 69.6 | 10 | — |
| sales | 69.0 | 23 | — |
| dashboard | 33.3 | 2 | — |
| navigation | 25.0 | 2 | — |
| settings | 20.0 | 6 | — |
| taxes | 12.5 | 4 | — |
| mobile | 0.0 | 5 | — |
| inventory, time, projects | 0.0 | 5 | (could-haves) |

### Must-haves not done: none

27 should-haves and could-haves are still missing, and six should-haves are partly done. They're listed in `features.csv` and in the output of `python parity.py features.csv`.

## Layout score: not measured

`replica/screens/` still holds only its README, so there's nothing of the original to compare against. To get a layout score, capture by hand the original's public pages or your own account. Don't script or scrape them. Use 1440×900 and 390×844, named by screen ID (`S11.png`, `S11-390.png`), then run /replica-diff again.

**Clone regression.** `clone-screens/` holds 152 shots across 36 screen IDs (of 54), plus sign-in and stub pages. The build added 4:
- S21-attachments (an invoice with a file attached), at both widths
- S32-files (a new expense with a file waiting to be saved), at both widths

I compared every older shot with the set from the last run (c90906c), pixel by pixel. Diffs are in `diffs/regress-AT-*.png`.

**Changed on purpose:**
- **New forms: S21 invoice (98.8), S25 sales receipt (95.4), S26 credit memo (99.1), S30 bill (99.4 to 99.7), S32 expense (99.5), S33 vendor credit (96.1, 7% taller).** Each has the new Attachments drop zone under the notes. The purchase forms lose the line that said files could only be added after saving.
- **Edit forms: S21-edit and S21-draft-edit (99.0 to 99.5).** A line says attached files are changed on the document's page.
- **Views: S21-view and S21-draft (95.9 to 99.6), S35 and S36 journal entry and transfer views (98.7 to 99.6).** The Attachments panel at the bottom.

**Not on purpose:**
- **S46 audit log (96.8, and 88.8 at 390px):** new rows from the screenshot run, as on every run. The layout is the same.

**Everything else** matched to 100.

**The new shots, by eye:** fine at both widths. The long file name wraps inside its row on a phone. In the full-page S32-files shot, the sticky Save bar is drawn over the waiting file's row. That's how full-page captures draw fixed bars; on screen the bar stays at the bottom of the window.

## Behaviour differences, by built flow

Click counts for the original are approximate, from the recon map's walkthroughs. The attachment rows are new or updated; the rest carry over.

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
| F09 receipt | phone photo, read and matched to a bank line | drop the receipt on the expense form as you fill it in (or on the saved expense); no reading or matching | build reading and matching (M7) |
| S52 attachments | attach on any transaction form; files kept in a list for later | the same, on every transaction and every new form. Files upload as they're dropped, so Save doesn't wait for a big scan; Save and new starts the next form empty; a refused save keeps the files. Up to 25 MB each, checked by their contents, not their names | keep |
| S52 big files | large scans upload | straight from the browser to your storage bucket with a one-time signed address, then checked by the app; on Vercel nothing passes through its 4.5 MB request limit. Untested against a live bucket until you add your keys | keep; run manual check M-11 |
| S32 expense | separate Expense, Check and Card charge forms | one form; the account decides, "Paid by check" adds a number. Card refunds now exist as card credits (from banking) | keep |
| F04 invoice | ~8 clicks to create and send | ~8; one copy per recipient | keep |
| S21 invoice drafts | an invoice can be kept as a draft and sent later | Save draft keeps it out of the books, every balance and A/R aging, and it can't be sent or voided; Finish draft posts it (asking for the closing password in a closed period). On a phone, Save and new gives way to Save draft | keep |
| S18 tax-exempt customers | exempt status with a reason, used by sales tax | the same status, a reason from our own list and a certificate number, shown on the customer and the invoice form; it changes no amounts until sales tax on lines exists | build sales tax (should-have) |
| invoice PDF | any language prints | Latin, Greek, Cyrillic, Vietnamese and black-and-white emoji print, in embedded open fonts cut to each document (about 40 KB); Chinese, Japanese, Korean and right-to-left scripts print as ? | keep; add CJK fonts if your customers need them |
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
| S15 register editing | click a row to edit it, or type a new one at the top; a type picker for the new one | Edit on any row that touches one other account (a one-category expense or deposit, a transfer, a two-line journal entry) opens a panel in place; the rest open their form. Add a row in bank and card registers takes no type: the account and the column decide (another bank or card makes a transfer). Saves keep the version check, closing password and reconciled-line rules. Rows go oldest first, so new rows are added at the top, not where they'll land | keep; consider newest first and clicking anywhere on the row |
| S18 S29 opening balances | opening balance and date on a new customer or vendor | the same, as one open invoice or bill against Opening balance equity, saved with the customer or vendor or not at all. It's an ordinary document afterwards (pay, edit, void) | keep |
| S01 starter chart | a chart chosen from the industry typed at setup | a choice of seven kinds of business, showing what each adds before the books are made; the industry text is separate and optional | keep; let an existing company add a kind's accounts later |
| F13 close the books | closing date and password | the same, asked inline on every form and on bank lines | keep |
| sessions | stays signed in; 2-step verification | 30-day session, sign out everywhere; no 2FA | build 2FA before bank connections |

## Top five to build next

1. **Sales tax:** setup with agencies and combined rates, tax on invoice lines that leaves exempt customers out, and the return with a recorded payment. That's three should-haves (about 2.8 points), and the exemptions already built are waiting on it.
2. **Estimates and recurring transactions:** an estimate that's accepted and becomes an invoice, and a schedule that makes invoices on its own. These are the two biggest sales should-haves, worth about 1.8 points, and both reuse the invoice form.
3. **Finish the six partly done should-haves:**
   - the Home charts;
   - the purchase order behind + New;
   - the company logo, which can now use the upload path;
   - the members and invites screen;
   - the 1099 summary;
   - the Pay button on the customer's invoice page, with Stripe in test mode.
   These are about 2.8 points, mostly small.
4. **Customer statements, refund receipts, the cash flow statement and global search:** four self-contained should-haves, about 3.7 points. With items 1 to 3 that's about 11 points, which crosses 80.
5. **Accept a bank suggestion in one click** from the row, with an undo toast, plus the two S4s:
   - stack journal lines on a phone (BUG-028);
   - advance by the drawn width after joined emoji in the PDF (BUG-031).
   This is the only place banking still takes more clicks than the original.

Items 1 to 4 reach the shippable bar of 80 or more with no open S1 or S2. Item 5 is quality, not points.

## Next

Every must-have is done, so now is the time for `/replica-entrepreneur`. It reads what users of the original complain about, so the next should-haves are picked by the pain they fix rather than only by the feature list, and it finds the fixes that make the clone better than the original. Then run `/replica-build` on that list.
