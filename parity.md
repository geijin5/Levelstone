# Parity

Ledger (working name) against QuickBooks Online. Measured 2026-12-03 by /replica-diff at commit a463bc8, after M4 (purchases) and its test pass.

Previous runs: 19.9 after M1, 29.4 after M2, 37.7 after M3.

## Verdict: not shippable

**Overall 45.1 / 100.** This is the feature score alone. There's still no layout score (see below).

- **Must-haves:** 25 of 46 done, 10 more partly done, 11 not started. Any must-have that isn't done means not shippable.
- **Bugs:** none open at S1 or S2. `bugs.md` lists 17 found and 17 fixed: 1 S2, 10 S3, 6 S4.
- **Tests:** all pass.
  - 176 browser tests, in Edge at 1440px and 390px wide. Every screen gets an axe accessibility scan, and any console error or server error fails the test.
  - 96 unit tests.
- **In plain terms:** both sides of everyday bookkeeping are now in place.
  - Money in: invoices, payments, sales receipts, credit memos and deposits.
  - Money out: vendors, bills, paying bills in a batch, expenses, checks, card charges and vendor credits, with receipts attached.
  - Both reach the P&L and the balance sheet.
  - Bank transactions are still missing: no import, no "For review" list, no matching and no reconciliation. That's the work most users spend their time on, and the main reason it can't ship.

## Feature score

**How it's scored:**
- Weights are must 3, should 2, could 1. A partly done feature counts half.
- The 12 `skip` rows (payroll, banking licence, Intuit's own data and partners) are left out.
- Before scoring I refreshed one stale note: void and delete now cover every purchase type. The score didn't move.

| area | score | features | since M3 |
| --- | ---: | ---: | --- |
| onboarding | 100.0 | 2 | — |
| accounting | 81.1 | 13 | — |
| expenses | 75.0 | 8 | +75.0 |
| sales | 61.2 | 23 | — |
| dashboard | 33.3 | 2 | — |
| reports | 27.3 | 9 | — |
| navigation | 25.0 | 2 | — |
| settings | 20.0 | 6 | — |
| taxes | 12.5 | 4 | +12.5 (1099 tracking, partly done) |
| banking | 0.0 | 14 | — |
| mobile | 0.0 | 5 | — |
| inventory, time, projects | 0.0 | 5 | (could-haves) |

### Must-haves not done (21), in build order

**Not started (11)**
- **Banking:**
  - import bank files in CSV, QFX or OFX (S07)
  - skip duplicate lines when a file is imported again
  - the "For review" / Categorized / Excluded screen (S05, F02)
  - categorize a line, including splits
  - match a bank line to an existing payment, bill or deposit
  - bank rules with priority and auto-confirm (S08, F03)
  - reconcile to a statement (S10, S11, F10)
  - the reconciliation report and history (S12)
- **Reports:**
  - A/R and A/P aging
  - general ledger, and transaction detail by account

**Partly done (10)**
- **Expenses:**
  - A saved bill can't be edited yet; you void it and enter it again.
  - Files can only be attached on the saved page, and not yet on sales forms. Direct uploads are needed for files over 4.5 MB on Vercel.
- **Accounting:**
  - The account register has no edit-in-place row.
  - Customer and vendor opening balances have to be entered as open invoices and bills.
  - There's one starter chart of accounts, not one per industry.
  - Payments, receipts and credits can't be edited after saving (void and redo).
- **Reports:**
  - The P&L is accrual only.
  - There's no drill-down or export.
- **Sales:**
  - Customers can't be marked tax-exempt.
  - The PDF uses standard fonts, so emoji and non-Latin text print as "?", and there's no logo.
  - There's no draft status for invoices.

Should-haves and could-haves still missing: 34. They're listed in `features.csv` and in the output of `python parity.py features.csv`.

## Layout score: not measured

`replica/screens/` still holds only its README. The recon used public text sources only, with no account and no screenshots, so there's nothing of the original to compare against. Feature parity is the number that matters. Layout is the lesser score, and colour is ignored either way.

To get a layout score:
1. Take screenshots by hand of the original's public pages (app store screenshots, help-article images) or of your own account. Don't script or scrape them.
2. Use 1440×900 and 390×844.
3. Name them by screen ID, for example `S30.png` and `S30-390.png`.
4. Run /replica-diff again.

**Clone regression.** The clone's side is ready in `clone-screens/`: 44 screens and states, each at two widths. M4 added 11 of them (S28 to S33, the saved bill and payment views, the Expenses list, and S52).
- I re-shot everything after the M4 test fixes and ran a pixel diff against the set from the build. Every screen scored 100 except the audit log (S46: 94.9 at 1440px, 90.1 at 390px).
- That audit log change is the BUG-014 fix showing up: rows now read "Card charge", "Vendor credit CR-311", "Bill payment 1041" and "Vendor: Ćurić Paper & Print Supply", where they used to read "cc charge" and "Contact: …". I checked the new screenshot by eye.
- Diff image: `diffs/regress-S46-390.png`.

## Behaviour differences, by built flow

Click counts for the original are approximate, from the recon map's walkthroughs. The M4 rows are new; the M3 rows carry over unchanged.

| flow | original does | clone does | fix or keep |
| --- | --- | --- | --- |
| F08 bill and pay | ~10 clicks: enter the bill, then Pay bills, tick it, save | about the same: ~8 to enter a bill (the vendor fills in the terms and due date), then "Pay this bill" on the bill opens Pay bills with it already ticked, and 1 more to save | keep |
| F08 pay bills | one payment per vendor, then "Save and print" checks | one payment per vendor, credits used first (oldest first), check numbers in sequence from the first one you enter; no check printing | build check printing later (should-have) |
| F08 credits | vendor credits are offered in Pay bills | the same, ticked on by default. Typing a payment that ignores the credit gets a message saying what the credit takes off and the most you can pay (BUG-017) | keep |
| F08 overpaying | warns when the bank account would go negative | the same warning (it uses the balance in your books), and you can still save | keep |
| F08 two tabs | (not observable) | the second tab paying the same bill is refused with a message; a bill or credit voided in another tab is never used | keep |
| F08 editing | a bill can be edited after it's paid; payments may unapply | a bill with payments or credits can't be voided until they are; there's no bill editing yet | build bill editing (partly done) |
| F08 billable | bill lines can be marked billable to a customer | not built | build (M8, could-have) |
| F09 receipt | snap a photo on the phone, the app reads it and matches it to a bank line | on desktop, attach to a saved expense or bill, or upload first and attach later; the file type is checked from its contents; 25 MB cap | build mobile capture and reading (M7) |
| S32 expense | separate Expense, Check and Credit card charge forms | one form: the account you pay from decides expense or card charge, and a "Paid by check" box makes it a check with a number | keep (fewer forms to learn) |
| S29 vendor 1099 | stores the tax ID; shows it to editors | stores it encrypted with your key; only the last four digits are ever shown, even to the owner | keep |
| audit log | logs changes to transactions and lists | the same, plus adding and deleting files (BUG-015) | keep |
| F01 setup | ~14 clicks, including connecting a bank | ~6 (sign up, confirm email, name and time zone); no bank | build bank import (M5) |
| F04 invoice | ~8 clicks to create **and send** | ~8 to create and send; one copy per recipient; a failed resend leaves the old link working | keep |
| F05 online pay | customer pays from the emailed invoice in about 3 clicks | the customer view, the PDF and the Viewed status work; no Pay button | build (M7, Stripe) |
| F06 payment and deposit | ~9 clicks including the bank deposit | ~4 to record a payment, ~3 to deposit | keep |
| F11 reports | ~6 clicks; drill-down, cash or accrual, export | 2 clicks to the P&L; bills and expenses included; date ranges only | build (M6) |
| F13 close the books | closing date and password | the same, asked inline on every sales and purchase form | keep |
| sessions | stays signed in; 2-step verification | 30-day session, sign out everywhere; no 2FA | build 2FA before bank connections |

## Top five to build next

M5 (banking) covers 8 of the 11 must-haves not started. It's also the architecture's next milestone.

1. **Bank file import with duplicate skipping** (S07). CSV, QFX and OFX first, so no aggregator contract is needed. Each file is matched to an account and fingerprinted per line, so importing the same file twice adds nothing.
2. **The "For review" screen, with categorize and splits** (S05, F02). This is where bank lines become expenses, deposits and transfers. It can reuse the purchase form's category lines.
3. **Match to existing transactions, and bank rules** (S08, F03). A bank line that equals a recorded bill payment, payment or deposit matches it in one click. Rules categorize repeat payees with priority and auto-confirm.
4. **Reconcile, with its report and history** (S10, S11, S12, F10). Tick cleared lines until the difference reaches zero, with a report afterwards. Reconciled lines then warn before you edit them.
5. **General ledger, transaction detail, and A/R and A/P aging** (S40). Now that bills exist, A/P aging has data. This finishes the must-have reports, alongside cash basis, drill-down and export in M6.

After that, the partly done must-haves remain: bill editing, attachments on sales forms and direct uploads, the register's edit-in-place row, and an invoice PDF font that covers every language.

## Next

Run `/replica-build` for M5, banking. Run `/replica-entrepreneur` once the must-haves are in.
