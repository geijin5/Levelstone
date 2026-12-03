# Parity

Ledger (working name) against QuickBooks Online, measured 2026-12-02 by /replica-diff at commit 698562a.

## Verdict: not shippable

**Overall 19.9 / 100.** That is the feature score alone; there is no layout score (see below).

- Must-haves: **7 of 46 done** (14 more are partial). Any must-have missing means not shippable.
- Bugs: no open S1 or S2 (`bugs.md`: 8 found, 8 fixed).
- What exists works and is tested: sign up through invoice, payment, reports and account deletion, with database-enforced isolation between companies. It's milestone M1 of the build plan (the vertical slice), not a bookkeeping app yet. Nobody could run their books on it today: there are no bank transactions, bills, expenses, journal entries or reconciliation.

## Feature score

Weights: must 3, should 2, could 1; partial counts half; 12 `skip` rows (payroll, banking licence, Intuit data and the like) are left out. Before scoring I corrected two stale rows: the Home dashboard and the + New menu are built, so they're now `partial`, not `no` (+0.9).

### Parity: 19.9 / 100

features 19.9  (93 counted, must-haves 7 of 46 done)

Not shippable yet: 39 must-have features are not done.

### By area, weakest first
- expenses                       0.0  (8 features)
- banking                        0.0  (14 features)
- taxes                          0.0  (4 features)
- mobile                         0.0  (5 features)
- time                           0.0  (1 features)
- projects                       0.0  (1 features)
- inventory                      0.0  (3 features)
- settings                      10.0  (6 features)
- navigation                    25.0  (2 features)
- reports                       27.3  (9 features)
- sales                         30.2  (23 features)
- accounting                    32.4  (13 features)
- dashboard                     33.3  (2 features)
- onboarding                    75.0  (2 features)

### Missing, in build order
- [must] accounting: Account register with running balance, no  (S15)
- [must] accounting: Create edit and inactivate accounts with type and detail type, no  (S14)
- [must] accounting: Journal entry with balance check, no  (S35 F12)
- [must] accounting: Opening balances for accounts customers and vendors, no  (posts to opening balance equity)
- [must] accounting: Transfer between accounts, no  (S36)
- [must] accounting: Void and delete transactions with ledger reversal, no  (all transaction forms)
- [must] banking: Bank rules with conditions priority and auto-confirm, no  (S08 F03)
- [must] banking: Bank transactions screen For review Categorized Excluded, no  (S05 F02)
- [must] banking: Categorize transaction with split, no  (F02)
- [must] banking: Dedupe re-imported bank lines, no  (hard part 2)
- [must] banking: Import bank transactions from CSV QFX OFX, no  (S07; phase 1 bank source)
- [must] banking: Match bank line to existing invoice payment bill or deposit, no  (F02 F05; hard part 2)
- [must] banking: Reconcile account to statement with difference to zero, no  (S10 S11 F10)
- [must] banking: Reconciliation report and history, no  (S12)
- [must] expenses: Attach files to transactions, no  (S52)
- [must] expenses: Bill entry with category and item lines, no  (S30 F08)
- [must] expenses: Expense check and credit card charge entry, no  (S32)
- [must] expenses: Pay bills in a batch, no  (S31 F08)
- [must] expenses: Vendor credit, no  (S33)
- [must] expenses: Vendors list and detail, no  (S28 S29)
- [must] reports: A/R and A/P aging reports, no  (S40)
- [must] reports: General ledger and transaction detail by account, no  (S40)
- [must] sales: Credit memo and applying credits, no  (S26 F18)
- [must] sales: Customer detail with transaction history, no  (S17)
- [must] sales: Customer form with terms and tax status, no  (S18)
- [must] sales: Invoice PDF, no  (own template design)
- [must] sales: Sales receipt, no  (S25)
- [must] accounting: Audit log of every change, partial  (S46; build: audit trigger records changes, users can neither forge nor delete it (tested); no S46 screen yet)
- [must] accounting: Close the books with closing date and password, partial  (S43 F13; hard part 3; build: DB trigger blocks posts before closing date; no settings screen yet)
- [must] accounting: Seeded default chart of accounts by industry, partial  (S13; write your own seed list; build: one starter chart (35 accounts); not per industry yet)
- [must] accounting: Sub-accounts with roll-up totals, partial  (S14 S40; build: roll-up in list and reports; no UI to create sub-accounts until S14)
- [must] onboarding: Company setup wizard (name industry entity type fiscal year start), partial  (S01; build: name industry time zone fiscal start method; no entity type yet)
- [must] reports: Profit and loss report (cash and accrual), partial  (S40 F11; build: accrual only; cash basis in M6)
- [must] reports: Report date ranges drill-down and PDF/CSV export, partial  (S40 F11; build: date presets and custom range; no drill-down or export)
- [must] sales: Customers list with money bar, partial  (S16; build: list with open and overdue balances and search; money bar is on Sales)
- [must] sales: Invoice create edit send by email, partial  (S21 F04; build: create only; no edit or email yet)
- [must] sales: Invoice statuses (draft sent viewed partial paid overdue voided), partial  (S27; build: open partial paid overdue; no sent/viewed/voided yet)
- [must] sales: Products and services (service and non-inventory), partial  (S19 S20; build: created inline from the invoice; no S19/S20 screens yet)
- [must] sales: Undeposited funds and bank deposit, partial  (S37 F06; build: payments can wait in Payments to deposit; deposit screen S37 not built)
- [should] banking: Connect bank via licensed aggregator (Plaid MX Teller), no  (S06 F01; your own aggregator contract)
- [should] banking: Finish reconciliation with adjusting entry, no  (help article 8)
- [should] banking: Receipt upload and email-in with field extraction, no  (S09; OCR via your own provider)
- [should] banking: Save reconciliation for later and resume, no  (S11)
- [should] banking: Undo a reconciliation, no  (S12)
- [should] banking: Warn on editing reconciled transactions, no  (hard part 3)
- [should] mobile: Mobile receipt capture and match, no  (S57 F09)
- [should] mobile: Mobile view and review bank transactions, no  (S60)
- [should] navigation: Global search across transactions and contacts, no  (S04)
- [should] reports: Cash flow statement, no  (S40)
- [should] reports: Customize report columns filters and compare periods, no  (S40)
- [should] reports: Saved custom reports, no  (S39)
- [should] sales: Automatic invoice reminders and late fees, no  (S43 Sales)
- [should] sales: Custom form styles (logo colours fields), no  (S44; original designs only)
- [should] sales: Customer statements, no  (S55 F20)
- [should] sales: Discounts and shipping on invoices, no  (S21)
- [should] sales: Estimates with accept and convert to invoice, no  (S23 F07)
- [should] sales: Payment payout matching with fees, no  (F05)
- [should] sales: Recurring transactions (scheduled reminder unscheduled), no  (S38 F16)
- [should] sales: Refund receipt, no  (S26)
- [should] settings: Company settings (address EIN logo fiscal year accounting method), no  (S43)
- [should] settings: Import customers vendors items and accounts from CSV, no  (S47 F17)
- [should] settings: Numbering preferences and custom transaction numbers, no  (S43 Advanced)
- [should] taxes: Sales tax on invoice lines and customer exemptions, no  (S21)
- [should] taxes: Sales tax returns and record tax payment, no  (S41 F14)
- [should] taxes: Sales tax setup with agencies and combined rates, no  (S42 F14)
- [should] taxes: Vendor 1099 tracking and 1099 summary report, no  (report only; no e-file)
- [should] dashboard: Home dashboard with bank balances P&L and invoice status, partial  (S02; build: money owed (open/overdue), book balances of bank accounts, this month's P&L, shortcuts; no live bank balances (no feed yet) or charts)
- [should] navigation: Global + New menu, partial  (S03; build: menu with every create action grouped by area; invoice and receive payment work, the rest open stub pages)
- [should] sales: Online invoice payment page (card and ACH via Stripe), partial  (S22 F05; replaces QuickBooks Payments; build: Stripe webhook records card/ACH payments into clearing and pays the invoice (signed-event tests); no pay page or PaymentIntent route yet (M7))
- [should] settings: Users and roles (admin standard reports-only accountant), partial  (S45 F19; build: 5 roles enforced by RLS and can(), tested per role; no invite or members screen yet (S45))
- [could] accounting: Classes and locations tagging, no  (S50)
- [could] dashboard: AI chat over your own books, no  (your data only; your own LLM integration)
- [could] expenses: Billable expenses pushed to invoices, no  (S30)
- [could] expenses: Purchase orders and copy to bill, no  (S34)
- [could] inventory: Bundles, no  (S20)
- [could] inventory: Inventory quantity adjustment, no  (S54)
- [could] inventory: Inventory quantity tracking and COGS (FIFO), no  (S20 S54)
- [could] mobile: Mobile dashboard and reports, no  (S56 S61)
- [could] mobile: Mobile invoice create with signature, no  (S59)
- [could] mobile: Mobile mileage auto-tracking with business or personal swipe, no  (S58 F15; background GPS)
- [could] projects: Projects with profitability, no  (S49)
- [could] reports: Budgets vs actuals, no  (S48)
- [could] sales: Progress invoicing from estimates, no  (F07 edge)
- [could] settings: Custom fields on forms, no  (S51)
- [could] settings: Tags, no  (S51)
- [could] time: Time tracking with billable hours, no  (S53)

### Left out on purpose (not scored)
- QuickBooks Payments merchant processing and card reader: regulated money transmission and hardware; use Stripe
- Intuit direct bank feed partnerships: partner deals; use a licensed aggregator or file import
- QuickBooks Checking business bank account: needs a banking licence or partner bank
- Bill Pay ACH money movement: money transmission; record payments made elsewhere
- QuickBooks Capital loans: lending licence and partner capital
- Payroll and payroll tax filing: regulated tax service and outside the slice; journal-entry payroll instead
- 1099 e-filing: needs IRS e-file authorization; export the report
- Income tax filing and Business Tax AI estimates: regulated tax prep service
- Live Bookkeeping experts and Priority Circle support: people not software
- Insights benchmarked on 7M businesses: data Intuit owns
- App marketplace and third-party integrations: partner network
- QuickBooks brand logos illustrations and template designs: owned by Intuit; rebrand with /replica-brand

## Layout score: not measured

`replica/screens/` is empty. Recon used public text sources only (help articles, pricing, changelog), with no account and no screenshots, so there's nothing to compare against. Layout parity is the lesser number here anyway: it measures whether a switcher feels at home, and colour is ignored.

To get it: take screenshots by hand of the original's public pages (app store listing screenshots, help-article images) or of your own account if you have one, at 1440×900 and 390×844, named by screen ID (`S21.png`, `S21-390.png`), and run /replica-diff again. Don't script or scrape them.

The clone's side is ready: `clone-screens/` was re-shot after the test fixes (34 images, 17 screens at two widths). A pixel regression against the previous set shows only the two phone-width forms changed (S21 97.9, S24 98.4): that's the Save bar now pinned to the bottom (BUG-005). The diff images are `diffs/regress-S21-390.png` and `diffs/regress-S24-390.png`. Every other screen is unchanged at 100.

## Behaviour differences, by built flow

Click counts for the original come from the recon map's walkthroughs (approximate).

| flow | original does | clone does | fix or keep |
| --- | --- | --- | --- |
| F01 setup | ~14 clicks, including connecting a bank | ~6 (sign up, confirm email, name + time zone); no bank, no entity type | build: bank import (M5); entity type in S43 (M2) |
| F04 invoice | ~8 clicks to create **and send** | ~7 to create; can't send, edit or void | build: send + PDF + edit/void (M2-M3). Keep: inline customer and product, terms set the due date |
| F04 numbering | auto-numbers; a duplicate number is a warning you can override | auto-numbers; a duplicate is refused | keep (stricter is safer for your own books) |
| F05 online pay | customer pays from the emailed invoice in 3 clicks | webhook only; no pay page | build (M7) |
| F06 payment | ~9 clicks including the bank deposit | ~4 to record (Receive payment from the customer row, amount is filled in from open invoices); can't make the deposit | build: deposit screen S37 (M3) |
| F06 two tabs | (not observable from public sources) | second save of the same invoice is refused with a message | keep |
| F11 reports | ~6 clicks; drill-down, cash/accrual, export | 2 clicks to the P&L; ranges only; no drill-down, cash basis or export | build (M6) |
| sessions | stays signed in; 2-step verification | 30-day session, sign out everywhere; no 2FA | build: 2FA before bank connections (backend.md gap 1) |
| emails | invoice emails, reminders, receipts | account emails only (confirm, magic link, reset, notices) | build with invoice send (M3) |
| errors | (not observable) | every form shows field messages; junk URLs render the page instead of crashing (tested) | keep |

Fewer clicks than the original on create invoice and record payment, but only because the clone does less (no send, no deposit). That doesn't count as a win yet.

## Top five to build next

In the architecture's build order (M2 accounting core, then M3 sales), which is also the missing list's order:

1. **Chart of accounts: create, edit, inactivate, sub-accounts, opening balances, and the account register** (S14, S15). The books' backbone; 3 must-haves.
2. **Void and delete with ledger reversal, and editing an invoice** (all forms). Every mistake is currently permanent.
3. **Journal entry and transfer** (S35, S36, F12). The database already refuses unbalanced entries; it needs the screens.
4. **Company settings with closing date and password, and the audit log screen** (S43, S46). The database rules exist (tested); turns two partials into done.
5. **Invoice send by email with a PDF, customer detail and the deposit screen** (S17, S21, S37, M3). Finishes F04 and F06 end to end.

After those, M4 (vendors, bills, expenses) and M5 (bank import, categorize, match, rules) are the two weakest areas at 0%.

## Next

`/replica-build` for the gaps, starting with M2. /replica-entrepreneur comes once the must-haves are in.
