# Test plan

Ledger (working name). Written 2026-12-02 by /replica-test, extended 2026-12-03 for M3 (sales), M4 (purchases), M5 (banking from files) and M6 (reconcile and reports), and 2026-12-04 for edit after saving. Case IDs: H = happy path, E = edge, N = negative.
**auto** = a Playwright case in `app/e2e/` (or a vitest case in `app/test/`, marked unit), **manual** = in the checklist at the end, **blocked** = the feature isn't built yet (milestone in brackets).

Every automated case also fails on a console error, an uncaught page error or any 5xx response (`e2e/fixtures.ts`), and every screen gets an axe WCAG 2.1 AA scan at 1440px and 390px (`e2e/screens.spec.ts`).

Run: `cd app && npm run test:e2e` (builds, seeds a fresh database with two users, runs in Edge). `npm test` for unit tests.

## Cross-cutting edge list, and where each is covered

| edge | how it's covered |
| --- | --- |
| empty input | AUTH-E1, F01-E1, F04-N1, F04-E13, F06-N1, F18-N1, M3-R2 |
| very long input | F10-E6, F01-E1 (66 chars), F04-E7 (680-char line), F04-E18 (300-char word at 390px), M3-C1 (60-char name) |
| emoji and accents | F01-E1, F04-E1, F04-E15 (view, customer view, PDF), AUTH-E2 |
| two tabs | EDIT-X1, EDIT-X3, F10-E3, F10-N2, F06-E2, F06-E6 (same deposit), F06-N3 (void in the other tab), F08-E3, F02-E1 |
| double click on submit | EDIT-X2, F10-E4, AUTH-E3, F01-E2, F04-E2, F04-E14 (Send), F06-E4, F25-E1, M3-C6 |
| back button | EDIT-X5, F04-E9, F06-E8, F10-E5 |
| refresh mid-flow | F01-E3, F10-H1 (ticks kept) |
| slow network, offline | manual M-6 (the app has no offline mode; checks it fails visibly) |
| expired session | EDIT-X4, F04-E11, F04-E17 (Send), AUTH-E4 |
| second user's data | ISO-1, ISO-6, M3-C4, F04-N4 (PDF, edit, receipt, deposit list), `test/rls.test.ts` (unit, every table) |
| time zones and DST | F11-E6 (browser at UTC+14), manual M-7 (DST) |
| mobile width | every screen at 390px (A11Y-*), F01-A11Y, F04-E12, F06-E5, F11-E7 |
| keyboard only | EDIT-X6, KBD-1, F01-A11Y, F10-E7 |
| screen reader labels | axe on every screen; manual M-5 with a real screen reader |

## AUTH Accounts (added in /replica-backend)

| id | case | how |
| --- | --- | --- |
| AUTH-H1 | Sign up, confirm by the emailed link, land on setup | auto |
| AUTH-H2 | Sign in, sign out, magic link, reset, change password, delete account | auto (`npm run e2e` slice), unit `test/auth.test.ts` |
| AUTH-E1 | Empty email, short password: field messages, typed email kept | auto |
| AUTH-E2 | Plus-addressing in the email | auto |
| AUTH-E3 | Double click Create account: one email | auto |
| AUTH-E4 | Signed-out deep link → sign in with `?next=` | auto |
| AUTH-E5 | Session cookie is http-only, SameSite=Lax | auto |
| AUTH-N1 | Wrong password: one generic message | auto |
| AUTH-N2 | `?next=//evil`, `/\evil`, `https://evil` are dropped | auto |
| AUTH-N3 | Junk or used confirm link says so | auto |
| AUTH-N4 | Rate limits on sign-in, sign-up and email sends | unit |
| AUTH-A11Y | All six auth pages pass axe and fit 390px | auto |

## F01 Owner sets up the company and connects a bank

| id | case | how |
| --- | --- | --- |
| F01-H1 | Setup creates the company with a starter chart of accounts | auto |
| F01-H2 | Connect a bank: token encrypted and unreadable when signed in, new or existing account per Plaid account, wrong kind or already-connected refused and the item removed at Plaid | unit (fake Plaid); manual in Plaid sandbox (`user_good` / `pass_good`) |
| F01-H3 | Sync: posted lines only, signs flipped to ours, start date respected, pages followed, balances, cursor; modified/removed while under review; mid-pagination restart | unit |
| F01-E4 | Bank needs signing in again: banner in Banking, status and "Sign in again" on Bank connections; daily job skips it | unit + e2e OM-4 |
| F01-E5 | Disconnect asks first (Cancel focused), removes at Plaid, keeps lines | unit + e2e OM-5 |
| F01-E6 | Plaid webhook: signature, body hash, age, `alg` checked; codes set the status | unit |
| F01-E7 | Keys not set: Bank connections points to statement upload | e2e OO-2 |
| F01-N2 | Reports-only role can't connect; second company sees no connections | unit |
| F01-E8 | Bank signs in on its own site (phone browser): link token carries PLAID_REDIRECT_URI (new and reconnect); the return page resumes Link from this tab, or says it can't and offers Start again | unit + e2e OM-8; manual in sandbox with "Platypus OAuth Bank" on a phone |
| F01-E1 | Empty name refused; 66-char name with emoji and accents kept exactly, fits 390px | auto |
| F01-E2 | Double click Create my books: one company | auto |
| F01-E3 | Refresh mid-setup: still on setup, still signed in | auto |
| F01-A11Y | 390px, Enter submits | auto |
| F01-N1 | Bank login fails / user cancels Link | manual in Plaid sandbox (`user_bad`); the dialog shows Plaid's message |

## F02 Review a bank line (S05)

Specs: `e2e/m5-banking.spec.ts` (M5-*), `e2e/m5-edges.spec.ts` (F02-*, F03-*, S07-*), unit `test/banking.test.ts`, `test/bank-parse.test.ts`.

| id | case | how |
| --- | --- | --- |
| F02-H1 | Open a line by keyboard, split across two categories, Add: Categorized shows "(split)"; Undo puts it back | auto (M5-R2), unit |
| F02-H2 | Accept a suggested match in one click; the expense is linked from Categorized | auto (M5-R3), unit |
| F02-H3 | Money in pays an open invoice: the payment is recorded, the invoice closes; Undo reopens it | auto (M5-R4), unit |
| F02-E1 | Two tabs file the same line: the second is refused, one expense | auto |
| F02-E2 | Double click Add: one expense | auto |
| F02-E3 | Transfer between own accounts: suggested on both sides whichever was uploaded first; both lines filed (BUG-019) | auto, unit |
| F02-E4 | Voiding the expense a line made, from the expense page: the line goes back to For review | auto, unit |
| F02-E5 | Back and reload after filing: the line isn't offered again | auto |
| F02-E6 | 60-character unbroken description with emoji and accents at 390px, editor open; axe | auto |
| F02-E7 | Search by amount as "1234.50", "$1,234.50", "1234.5" or "-1234.50" (BUG-018) | auto, unit |
| F02-E8 | Accept suggestions in bulk: lines with nothing to accept are counted, not filed | auto (also M5-R5 exclude and restore) |
| F02-E9 | Several transactions that add up match one line; ones that don't are refused with both totals | unit |
| F02-E10 | Card line matches a card charge already entered; a card refund becomes a card credit | unit |
| F02-E11 | Splits that don't add up: refused with both amounts | auto (F02-H1), unit |
| F02-N1 | Line in a closed period: closing password asked; wrong one refused | auto, unit |
| F02-N2 | Filing after the session ended: goes to sign in; the line still waits | auto |
| F02-N3 | Junk and foreign ids in `?account=`, `?tab=`, `?q=`, rule ids: ignored or not found | auto |
| F02-N4 | A category made inactive meanwhile; an expense already matched to another line | unit |
| F02-N5 | Viewer role: no buttons; actions refused by the server | unit (permissions), by design of `actionContext("write")` |

## F03 Bank rules (S08)

| id | case | how |
| --- | --- | --- |
| F03-H1 | "Make a rule" from a line: the form starts with its words and direction (BUG-020) | auto |
| F03-H2 | Create a rule with a 60/40 split; the next upload suggests it with the split amounts; delete it | auto (M5-B1) |
| F03-E1 | Two rules fit: the higher wins; moving the other up changes the suggestion | auto, unit |
| F03-E2 | Auto-add rule: new lines filed on upload, and the result says how many | auto, unit |
| F03-E3 | Accented rule text matches accented statement text; turning a rule off drops its suggestion | auto |
| F03-E4 | Auto-add into a closed period: left as a suggestion, the upload still succeeds | unit |
| F03-E5 | Rule form at 390px; axe | auto (M5-B2) |
| F03-N1 | Half-filled rule: refused field by field; double click on an invalid form saves nothing | auto |
| F03-N2 | Percentages not adding to 100, A/R or A/P as category, duplicate name, amount condition with "contains" | auto (M5-B1), unit |

## S07 Upload a statement

| id | case | how |
| --- | --- | --- |
| S07-H1 | Two-column CSV mapped and previewed, bad row reported; the same file again adds nothing | auto (M5-U1), unit |
| S07-E1 | OFX download: no column step, bank balance on the account card; the same download again adds nothing | auto |
| S07-E2 | Card file with charges as positive: flip ticked for you | auto |
| S07-E3 | European file: byte-order mark, semicolons, day/month/year, comma cents | auto, unit |
| S07-E4 | Double click Import: lines come in once | auto |
| S07-E5 | Back keeps the account; over 3 MB and empty files refused before upload | auto |
| S07-E6 | Two identical lines on one day both kept; overlapping file adds only the new one; CSV then OFX of the same lines not doubled | unit |
| S07-N1 | Not a statement (PNG), unreadable rows (Import disabled), no account chosen | auto (M5-U2) |
| S07-N2 | An account that isn't a bank or card; another company's account | unit |

## F04 Create and send an invoice

| id | case | how |
| --- | --- | --- |
| F04-H1 | Invoice an existing customer; on Sales and on the customer's balance | auto |
| F04-H2 | Send by email with link and PDF; customer opens it with no login; invoice shows Viewed; resend retires the old link | auto (M3-I2) |
| F04-E1 | New customer inline, name with emoji and accents kept | auto |
| F04-E2 | Double click Save: one invoice | auto |
| F04-E3 | Terms change the due date | auto |
| F04-E4 | Number already used: refused with a message | auto |
| F04-E5 | Sales tax line | blocked (M5) |
| F04-E6 | Discount | blocked (moved to M5 with tax) |
| F04-E7 | 680-char description, qty 999,999,999 × rate 99,999,999: refused or saved, never a crash | auto |
| F04-E8 | Date inside a closed period asks for the closing password | blocked (F13 UI) |
| F04-E9 | Back then forward after saving: no second invoice | auto |
| F04-E10 | Junk `?saved=` / `?customer=` ignored | auto |
| F04-E11 | Session expired mid-form: Save goes to sign in | auto |
| F04-E12 | 390px: form fits, Save visible without scrolling | auto |
| F04-N1 | No customer: refused with a message | auto |
| F04-N2 | Totals are re-derived on the server (client total ignored) | unit |
| F04-E13 | Send: empty To and malformed addresses refused; two addresses get one copy each | auto |
| F04-E14 | Double click Send: one email | auto |
| F04-E15 | Emoji and accents in customer and line: invoice view, customer view and PDF all work | auto |
| F04-E16 | Edit can't take the total below what's paid; customer fixed once a payment is applied | auto, unit |
| F04-E17 | Session gone, then Send: sign in, nothing sent | auto |
| F04-E18 | 60-char unbroken name, 300-char unbroken line at 390px: no sideways scroll on invoice, customer, lists, customer view | auto |
| F04-E19 | Provider fails for one of two recipients: a retry doesn't send the other a second copy | unit |
| F04-E20 | A resend that fails completely keeps the earlier customer link working | unit |
| F04-E21 | Owner opening their own link sees a preview banner and doesn't mark it Viewed | auto (M3-I3) |
| F04-N3 | Void invoice: no Edit or Send; edit URL explains; the customer link says it was cancelled, $0.00 | auto |
| F04-N4 | Another company: PDF 404, edit and receipt not found, their deposit list doesn't show it | auto |
| F04-N5 | Unknown or retired link: plain message, no error | auto (M3-I4) |

## F05 Customer pays online

| id | case | how |
| --- | --- | --- |
| F05-H1 | Pay page with Stripe test card `4242…`; invoice paid, money in clearing | Pay button and Checkout session: e2e OM-1 + unit (fake Stripe: amount from the database, on the business's account, no fee); webhook: unit; end to end: manual in Stripe test mode |
| F05-H2 | Admin sets up card payments: one Stripe account per company, onboarding link, status; Pay button switch hides the button | unit + e2e OM-3 |
| F05-E2 | Back from Checkout: thanks, no second Pay button; a bank payment on its way blocks another | e2e OM-2 + unit |
| F05-N4 | A payment naming our invoice from another Stripe account, or from the platform: ignored | unit |
| F05-N5 | Keys not set, or a reports-only role: no setup button | e2e OO-1, OO-3 |
| F05-H3 | Fee from the charge's balance transaction booked against clearing, on the business's account | unit |
| F05-H4 | Refund: books only what's new, uses overpaid credit first, reopens the invoice, A/R follows; payment and Refund can't be voided | unit + e2e OM-6 |
| F05-H5 | Payout: only the part from invoices paid here moves to the bank (pages followed), the rest is counted; booked once | unit + e2e OM-7 (list) |
| F05-E3 | Admin picks the payout bank account and the fee expense; wrong types refused | unit + e2e OM-7 |
| F05-N6 | Refunds, payouts and disputes from accounts that aren't ours, or on payments that aren't ours: ignored | unit |
| F05-H6 | Dispute: money taken reopens the invoice, fee to the fee account, booked once per balance transaction; a win returns it as a payment and the fee; a lost one leaves the invoice open; found by charge without a payment intent | unit + e2e OM-7 (list), OM-9 |
| F05-H8 | Lost dispute: invoice flagged; write-off is a credit memo against Bad debts that closes what the dispute reopened; refused for open/won disputes, twice, before the invoice date, or by outsiders; can't be edited; voiding reopens | unit + e2e OM-7, OM-10 |
| F05-H7 | Failed payout: transfer moved back to clearing once; failed-before-paid noted with its contents; the next payout counts its payout_failure line | unit + e2e OM-7 |
| F05-N1 | Unsigned or badly signed webhook: 400 | auto |
| F05-E1 | Signed event for an unknown invoice is ignored; replay answers "duplicate" | auto |
| F05-N2 | Card declined `4000 0000 0000 0002`: invoice stays open, customer sees why | manual: Stripe Checkout shows the decline on its own page; nothing is recorded |
| F05-N3 | `payment_failed` / `processing` update the online payment | unit |
| CRON-N1 | Cleanup job needs its secret | auto |

## F06 Record a cheque/cash payment and deposit it

| id | case | how |
| --- | --- | --- |
| F06-H1 | Partial payment to Payments to deposit: "Not deposited" | auto |
| F06-H2 | Bank deposit groups payments; receipt shows Deposited | auto (M3-R1), unit |
| F06-E1 | Overpayment leaves a credit | auto |
| F06-E2 | Two tabs pay the same invoice in full: second refused | auto |
| F06-E3 | Match the deposit to a bank line | blocked (M2) |
| F06-E4 | Double click Save: one payment | auto |
| F06-E5 | 390px, axe | auto |
| F06-N1 | Zero amount refused | auto |
| F06-N2 | Junk `?customer=` / `?invoice=` ignored | auto |
| F06-N3 | Paying an invoice that was voided in another tab: refused, nothing applied | auto |
| F06-E6 | Two tabs deposit the same receipt: second refused | auto |
| F06-E7 | Void a deposit: its receipt waits to be deposited again | auto, unit |
| F06-E8 | Back then reload after a deposit: nothing offered twice | auto |
| F06-N4 | Deposit with nothing ticked: message | auto (M3-R2) |

## F07 Estimate to invoice — blocked (M3)
F07-H1 estimate → accepted → invoice copies lines; F07-E1 convert twice; F07-N1 estimate deleted meanwhile.

## F08 Enter a bill and pay it

Specs: `e2e/m4-purchases.spec.ts` (M4-*), `e2e/m4-edges.spec.ts` (F08-*), unit `test/purchases.test.ts`.

| id | case | how |
| --- | --- | --- |
| F08-H1 | Enter a bill, "Pay this bill", save: payment lists the bill, bill reads Paid | auto (M4-B1) |
| F08-E1 | Part payment: bill Partly paid with the rest owing | auto |
| F08-E2 | Two vendors in one run: one payment each, check numbers in sequence | auto, unit |
| F08-E3 | Two tabs pay the same bill in full: second refused, one payment | auto |
| F08-E4 | Double click Save payments: one payment | auto |
| F08-E5 | Pay from a credit card: no check number, no balance warning, bill paid | auto |
| F08-E6 | Back then reload after paying: the bill isn't offered again | auto |
| F08-E7 | Void a bill payment: the bill owes the full amount again | auto |
| F08-E8 | 60-character name with no spaces, emoji and accents fits 390px on vendor, bill, pay bills and lists; axe | auto |
| F08-E9 | Keyboard only: enter a bill | auto |
| F08-E10 | Vendor credit voided in another tab: never applied | auto |
| F08-E11 | Full amount typed while a credit applies: the message explains the credit (BUG-017) | auto |
| F08-E12 | Vendor credit comes off first; payment is the difference | auto (M4-B2), unit |
| F08-E13 | Billable lines pushed to an invoice | blocked (M8) |
| F08-E14 | Payment matched when it clears the bank: a bank line matches the bill payment, or pays the open bill | unit (`test/banking.test.ts`), auto (M5-R3 for an expense) |
| F08-N1 | Void a bill with a payment: refused until the payment is voided | auto |
| F08-N2 | Payment dated before the bill: refused at the date field | auto, unit |
| F08-N3 | Paying a bill voided in another tab: refused, nothing paid | auto |
| F08-N4 | Junk `?vendor=`, wrong-type ids, junk filters: ignored or not found | auto |
| F08-N5 | Bill in a closed period: needs the closing password, wrong one refused | auto |
| F08-N6 | Overpaying, or using credit the vendor doesn't have: refused | auto (M4-B3), unit |
| F08-N7 | Duplicate bill number from the same vendor; bill with no lines | auto (M4-B4), unit |
| F08-N8 | Vendor you still owe made inactive: refused | auto (M4-V3), unit |

## EDIT Edit after saving (every form) — added 2026-12-04

Specs: `e2e/edit-purchases.spec.ts` (EDIT-H, -E, -N), `e2e/edit-sales.spec.ts` (EDIT-S), `e2e/edit-payments.spec.ts` (EDIT-P), `e2e/edit-journal.spec.ts` (EDIT-J), `e2e/edit-edges.spec.ts` (EDIT-X); unit `test/purchase-edit.test.ts`, `test/payment-edit.test.ts`, `test/journal-edit.test.ts`, `test/sales.test.ts`.

| id | case | how |
| --- | --- | --- |
| EDIT-H1 | Bill: change the amount, add a line; the view and A/P follow | auto |
| EDIT-S1 | Sales receipt: quantity and memo change; Cancel leaves it alone | auto |
| EDIT-P1 | Customer payment moved to another invoice; both invoices follow | auto |
| EDIT-P3 | Bill payment split across the vendor's bills | auto |
| EDIT-J1 | Journal entry re-split; unbalanced refused with the difference | auto |
| EDIT-J2 | Transfer: amount and account change | auto |
| EDIT-J3 | Card credit from a bank line re-split by category; total must match the line | auto |
| EDIT-E1 | Partly paid bill: vendor locked, total can't drop below what's paid | auto, unit |
| EDIT-E2 | Expense becomes a check with a number, then a card charge | auto |
| EDIT-E3 | Expense filed from a bank line: account locked, categories change | auto, unit |
| EDIT-E4 | Vendor credit opens in its form and saves | auto |
| EDIT-S2 | Used credit memo: customer locked, total floored | auto, unit |
| EDIT-P2 | Payment in a deposit keeps amount and account; the deposit swaps payments | auto, unit |
| EDIT-J4 | Reconciled entry: "Reconciled on" notice on its page; date and that bank's lines locked; a change to them refused with the reason | auto, unit |
| EDIT-X1 | Two tabs edit the same transaction: the second save is refused, the first stands (BUG-027) | auto, unit |
| EDIT-X2 | Double click Save changes on a payment edit: applied once | auto |
| EDIT-X3 | Deleted in another tab: "no longer exists"; voided in another tab: refused | auto |
| EDIT-X4 | Session ends while editing: Save changes goes to sign in | auto |
| EDIT-X5 | Back after saving, then Save changes again: refused as out of date | auto |
| EDIT-X6 | Keyboard only: change a transfer and save | auto |
| EDIT-X7 | 60-character unbroken name with emoji on the journal entry edit form at 390px; axe | auto |
| EDIT-E5 | Cancel and 390px on the purchase edit forms; EDIT-J2, EDIT-P3 at 390px | auto |
| EDIT-N1 | Void documents have no Edit; their edit address says they're void | auto, unit |
| EDIT-N2 | Reports-only and the edit addresses: "Your role can't do this" (EDIT-N2, S3, P4, J5) | auto |
| EDIT-N3 | Another company opening the edit addresses: not found, nothing shown (EDIT-X8) | auto, unit (`rls.test.ts`) |
| EDIT-N4 | Closed period: old or new date needs the closing password | unit (purchases, payments and deposits, journal entries); sales receipt and credit memo edits share the invoice path but have no closed-period test of their own |
| EDIT-N5 | Bank-line deposit can't be turned into a payment deposit (BUG-026) | unit |
| EDIT-N6 | Over-applying, another customer's invoice, more than a bill's balance | unit |
| EDIT-M1 | Slow network on Save changes | manual M-6 |

## SF Sales finishing: drafts, tax-exempt customers, PDF fonts — added 2026-12-04

Specs: `e2e/sales-finish.spec.ts` (SF-1 to SF-6), `e2e/sales-finish-edges.spec.ts` (SF-E1 to SF-E9); unit `test/sales-finish.test.ts` (11).

| id | case | how |
| --- | --- | --- |
| SF-H1 | Save draft: the page says draft, nothing owed, no Send, no Void; the Drafts filter finds it; Finish draft posts it and it can be sent | auto (SF-1) |
| SF-H2 | Save draft again keeps it a draft with the new lines; delete it | auto (SF-2) |
| SF-H3 | A customer marked exempt with a reason and certificate number; shown on the customer and the invoice form; back to taxable | auto (SF-4) |
| SF-H4 | The invoice PDF downloads for accented and emoji names; the embedded fonts have outlines for Latin, Greek, Cyrillic and emoji | auto (SF-5), unit |
| SF-E1 | Double click Save draft: one draft | auto |
| SF-E2 | Two tabs: one finishes, the other's Save draft is refused as out of date | auto |
| SF-E3 | Back after finishing, then Save draft: refused; still in the books | auto |
| SF-E4 | Keyboard only: Finish draft, then Finish invoice | auto |
| SF-E5 | Session ends before Save draft: sign in, nothing saved | auto |
| SF-E6 | A draft isn't on the payment form or A/R aging (BUG-029) | auto, unit |
| SF-E7 | Another company: not found on the draft, its edit form and its PDF | auto |
| SF-E8 | Reports only: draft page with no Finish draft, More or Send; edit address says the role can't | auto |
| SF-E9 | 100-character certificate number at 390px; keyboard reaches the checkbox and reason; axe | auto |
| SF-E10 | 390px new invoice: Save draft, Save, Cancel fit (Save and new hidden on phones) | auto (SF-6) |
| SF-E11 | 4,000-character unbroken description: PDF in seconds (BUG-030); 500 lines × 4,000 characters in about 10 s | unit |
| SF-E12 | 60-character company and customer names, 100-character street: the PDF header wraps (BUG-032) | unit |
| SF-N1 | A draft can't be sent or voided; a finished invoice can't go back to draft; exempt with no reason refused | unit, auto |
| SF-N2 | Finishing a draft dated in a closed period asks for the closing password | unit |
| SF-M1 | Open a PDF with joined emoji (family, flags) in a viewer: the gap after them (BUG-031, open) | manual |

## AF Accounting finishing: register edit in place, opening balances, starter charts — added 2026-12-04

Specs: `e2e/accounting-finish.spec.ts` (AF-1 to AF-10), `e2e/accounting-finish-edges.spec.ts` (AF-E1 to AF-E8); unit `test/accounting-finish.test.ts` (15), `test/accounting-finish-edges.test.ts` (7).

| id | case | how |
| --- | --- | --- |
| AF-H1 | Add a row to Checking (Office supplies, money out), then Edit it in place: new amount and memo, balance follows | auto (AF-1) |
| AF-H2 | A transfer added in Checking shows in Savings and is edited from there | auto (AF-3) |
| AF-H3 | New customer with an opening balance: owed at once, one open invoice with an "Opening balance" line; not income on accrual or cash P&L | auto (AF-8), unit |
| AF-H4 | New vendor with an opening balance: an open bill; the edit form has no opening balance | auto (AF-9), unit |
| AF-H5 | Setup for a café: the form says what it adds; the chart has Food sales and Tips owed to staff | auto (AF-10), unit |
| AF-E1 | Escape in the account picker closes the picker, not the row; Escape in the row cancels with nothing changed | auto (AF-E1, AF-2) |
| AF-E2 | Enter on a picker option chooses it and doesn't submit the row | auto |
| AF-E3 | Double click on Save adds one row | auto |
| AF-E4 | Keyboard only: Add a row, pick, type, Enter saves; Edit, change, Enter saves | auto (AF-E4, AF-2) |
| AF-E5 | Session ends before Save: sign-in, nothing added | auto |
| AF-E6 | 60-character accented emoji vendor on a row at 390px; edit panel passes axe; no sideways scroll | auto (AF-E6, AF-6), unit |
| AF-E7 | Opening balance without a date refused; $0.01 kept to the cent | auto |
| AF-E8 | The Opening balance product opens with its own account and can be renamed (BUG-033) | auto, unit |
| AF-E9 | Two tabs editing one row: the second Save is refused as out of date | auto (AF-5), unit |
| AF-E10 | A customer already has a product named "Opening balance" posting to income: it's left alone, a second one is made | unit |
| AF-E11 | Voided rows and rows with more than one other account aren't editable in place; invoices and payments in A/R open their form | unit, auto (AF-4) |
| AF-N1 | Another company's account or transaction id: nothing read, nothing changed | unit |
| AF-N2 | Reports-only role: no Add a row, no Edit | auto (AF-7) |
| AF-N3 | Expense flipped to money in, both columns filled, own account as the other side, A/R or A/P as the other side, a transfer to an income account, adding in a non-bank register: each refused with its reason | unit |
| AF-N4 | A row dated in a closed period needs the closing password | unit |
| AF-N5 | A refused opening balance saves neither the customer nor the invoice | unit |

## AT Attachments finishing: every transaction, unsaved forms, direct uploads — added 2026-12-04

Specs: `e2e/attachments-finish.spec.ts` (AT-1 to AT-7), `e2e/attachments-finish-edges.spec.ts` (AT-E1 to AT-E5, AT-N1); unit `test/attachments-finish.test.ts` (8), `test/attachments-finish-edges.test.ts` (3). Older upload tests (F09, M4-A, S46-E2) moved to the three-step upload.

| id | case | how |
| --- | --- | --- |
| AT-H1 | Files dropped on a new invoice before saving are attached when it's saved, and download | auto (AT-1) |
| AT-H2 | An 8 MB scan on a saved invoice goes straight to storage in one PUT and attaches | auto (AT-3) |
| AT-H3 | Payments and transfers have the Attachments panel (also receipts, credit memos, deposits, journal entries) | auto (AT-4) |
| AT-H4 | Start, send, finish; until finished a file is listed nowhere, can't be opened, linked or attached | unit |
| AT-E1 | A refused save keeps the files; the retry attaches them | auto |
| AT-E2 | Save while uploading waits, with a message; nothing saved | auto |
| AT-E3 | Save and new: files on the first expense, the fresh form starts empty | auto |
| AT-E4 | Keyboard only: Tab to the drop zone, Enter opens the chooser; Remove by keyboard | auto, auto (AT-6) |
| AT-E5 | 230-character names keep their extension; a long-named spreadsheet is accepted (BUG-034) | auto, unit |
| AT-E6 | A file taken off an unsaved form is deleted, not left on the Attachments page | auto (AT-2) |
| AT-E7 | 60-plus-character accented emoji file name at 390px: no sideways scroll | auto (AT-6) |
| AT-E8 | Session ended before uploading: "signed out", nothing saved | auto (F09-N1) |
| AT-E9 | Unfinished uploads over a day old are swept; finished ones and fresh ones stay | unit |
| AT-N1 | Junk bodies and sizes to the upload addresses: 400 with a plain reason, never 500 (BUG-035) | auto, unit |
| AT-N2 | A fake PDF is refused before it's sent; a page renamed .png is deleted after it lands | auto (AT-7), unit |
| AT-N3 | Over 25 MB refused before sending; more bytes than declared, a wrong token or a second send refused | auto (F09-E1), unit |
| AT-N4 | Another company: can't start onto your transaction, finish your upload, attach your files or download them | unit, auto (M4-A2) |
| AT-N5 | Cross-site start refused (403); reports-only can't start an upload | auto (M4-A2, AT-5) |
| AT-M1 | A live Supabase bucket: big file PUT to the signed URL, CORS, bucket size limit | manual (M-11, needs your keys) |

## F09 Expense with a receipt (desktop part; mobile capture is M7)

| id | case | how |
| --- | --- | --- |
| F09-H1 | Save an expense, attach a receipt, download it with its accented name | auto (M4-A1) |
| F09-E1 | File over 25 MB: refused in the browser, nothing uploaded | auto |
| F09-E2 | iPhone HEIC photo: accepted | auto |
| F09-E3 | Void expense: no drop zone | auto |
| F09-E4 | Card expense with no payee; on the Expenses list | auto (M4-E1) |
| F09-N1 | Upload after the session ended: "signed out" message, nothing saved | auto |
| F09-N2 | HTML renamed .pdf, empty file, .exe renamed .csv: refused (browser and server) | auto (M4-A1), unit |
| F09-N3 | Photo capture, OCR, match to a bank line | blocked (M7) |

## S28-S33, S52 purchases screens

| id | case | how |
| --- | --- | --- |
| S28-E1 | Accented names sort in place (BUG-013); search; axe at both widths | auto (M4-V1), unit |
| S28-E2 | Inactive vendor leaves the list and pickers, comes back with "Show inactive" | auto |
| S28-N1 | Vendor can't take a customer's display name | auto |
| S29-E1 | Tax ID only ever shown as the last four; blank keeps it; never in the edit page | auto (M4-V2), unit |
| S32-E1 | "Paid by check" only offered for bank accounts | auto |
| S32-E2 | Add a payee with emoji and accents from inside the form | auto |
| S32-N1 | Zero or no-category expense refused | auto |
| S52-E1 | Removing a file from a transaction keeps it on the Attachments page | auto (M4-A1) |
| S52-E2 | Attachments page dates read like every other date (BUG-016) | auto, unit |
| S46-E2 | Purchases read plainly in the audit log; tax ID change says "tax ID", never the ciphertext; adding and deleting a file is logged (BUG-014, BUG-015) | auto |
| F11-E5 | A bill and an expense reach the P&L; open bills are A/P on the balance sheet, which still balances | unit |

## F10 Monthly reconciliation (S10 S11 S12)

| id | case | how |
| --- | --- | --- |
| F10-H1 | Start, tick to zero, ticks survive a reload, finish, report, history, undo (M6-R1) | auto |
| F10-H2 | Card account: reconciled to what's owed, charges are money out | unit |
| F10-H3 | Lines already matched in the bank feed come ticked | unit |
| F10-E1 | Statement date on or before the last finished one: refused | auto, unit |
| F10-E2 | A reconciled line can't be voided or deleted (clear message); after undo it can | auto, unit |
| F10-E3 | Two tabs: finished in one, a tick in the other is refused and put back | auto |
| F10-E4 | Double click Finish: one reconciliation | auto |
| F10-E5 | Back after finishing: the report, not an editable workspace | auto |
| F10-E6 | 60-character name with emoji at 390px on S10, S11, report | auto |
| F10-E7 | Keyboard only: Space ticks, Enter finishes | auto |
| F10-E8 | Difference left: finish with an adjustment against Reconciliation differences (M6-R2) | auto |
| F10-E9 | Adjustment in a closed period needs the closing password | unit |
| F10-E10 | Save for later, resume from S10, edit statement info, discard (M6-R3) | auto |
| F10-E11 | An earlier reconciliation's report keeps its outstanding lines after later ones (BUG-021) | unit |
| F10-E12 | Beginning balance follows the reconciled lines after an undo and a void | unit |
| F10-E13 | Undoing a bank-feed line whose transaction is reconciled: refused with words | unit |
| F10-N1 | Missing date or balance: field errors (M6-N1) | auto |
| F10-N2 | Discarded in another tab: a tick says it's gone | auto |
| F10-N3 | Reports-only member: reads S10 and S12, no start, no ticks, no undo; axe at 1440px | auto |
| F10-N4 | Standard member: can reconcile, can't undo | auto |
| F10-N5 | Only the latest can be undone | unit |
| ISO-6 | Second company: can't open the workspace, history shows none of it (M6-N2) | auto, unit |

## F11 Run the P&L, drill in, export

| id | case | how |
| --- | --- | --- |
| F11-H1 | P&L shows income; balance sheet balances; axe | auto |
| F11-H2 | Drill from a P&L row into the ledger, then into a transaction | auto |
| F11-H3 | General ledger, trial balance, A/R and A/P aging (summary, detail) run; axe | auto |
| F11-E1 | Cash basis changes the P&L and says so; timing by payment, in proportion | auto, unit |
| F11-E2 | Export CSV: rows, plain numbers, totals; formulas defused, commas quoted | auto, unit |
| F11-E3 | Empty period says so | auto |
| F11-E4 | Saved custom report | blocked |
| F11-E5 | Start after end: warning | auto |
| F11-E6 | Browser at UTC+14 shows the same dates as Chicago | auto |
| F11-E7 | 390px fits (all six reports) | auto |
| F11-N1 | `2026-02-30`, month 13, `abc`, `9999-99-99` in the URL: page still renders | auto |
| F11-N2 | Unknown report: not-found page | auto |
| F11-N3 | Export signed out: sent to sign in; unknown or unbuilt report: 404 | auto |
| F11-N4 | Junk or unknown account in the ledger URL: all accounts (BUG-024) | auto, unit |
| F11-E8 | Drill from the balance sheet: this fiscal year's lines with the opening balance | auto |
| F11-E9 | Print (PDF): header, sidebar and options hidden | auto |
| F11-E10 | Aging as of a past date counts only payments by then; buckets from the due date | unit |
| F11-E11 | Trial balance debits equal credits; earlier years as retained earnings | unit |

## F12 Adjusting journal entry
F12-H1 balanced entry posts, adjusting box kept (EDIT-J1 enters and edits one); F12-N1 unbalanced refused (EDIT-J1, and the database constraint in `ledger.integration.test.ts`).

## F13 Close the books — partly unit-tested
F13-H1 set closing date (no UI yet); F13-N1 posting into a closed period without the password is refused (unit).

## F14 Sales tax — blocked (M5). F15 Mileage — blocked (M7). F16 Recurring invoice — blocked (M7). F17 CSV import — blocked (M2). F20 Customer statements — blocked (M7).

## F18 Credit memo or refund

| id | case | how |
| --- | --- | --- |
| F18-H1 | Credit memo goes against the open invoice; invoice lists it | auto (M3-CM1), unit |
| F18-H2 | Refund receipt (money back out) | blocked (M4, needs the cheque/expense side) |
| F18-E1 | Credit bigger than what's owed stays on the customer; Apply credit uses it on the next invoice | auto, unit |
| F18-E2 | Void a credit memo: the invoice owes the full amount again | auto, unit |
| F18-N1 | Zero credit memo refused | auto |

## Sales receipt (S25), customers (S16-S18), products (S19-S20), sales list (S27)

| id | case | how |
| --- | --- | --- |
| F25-H1 | Receipt into Payments to deposit, then deposited | auto (M3-R1) |
| F25-E1 | Double click Save: one receipt | auto |
| M3-C1 | 60-char accented customer, edit, list | auto |
| M3-C2 | Duplicate name and bad email refused on the field | auto |
| M3-C3 | A customer who owes money can't be made inactive | auto, unit |
| M3-C4 | Another company's customer: not found | auto |
| M3-C5 | Inactive customer isn't offered on a new invoice | auto |
| M3-C6 | Double click Save: one customer | auto |
| M3-P1 | Service with a price fills the rate on an invoice line | auto |
| M3-P2 | Inactive product, found under Show inactive | auto |
| S27-H1 | Filter by type, dates, customer; clear | auto (M3-F1) |
| S27-N1 | Junk filter values in the URL (bad type, script tag, impossible date, bad uuid, 320-char emoji query): list still renders | auto |

## F19 Invite a user or accountant — partly unit-tested
F19-H1 invite and accept: blocked (M7, no UI). F19-N1 each role sees and writes only what it may: unit (`rls.test.ts`, all 5 roles against `can()`). F19-N2 last admin can't delete their account: unit.

## ISO Second user (applies to every flow)

| id | case | how |
| --- | --- | --- |
| ISO-1 | Second user opens the first user's invoice and payment links: not found; their customer id isn't preselected; no names leak | auto |
| ISO-2 | Every company table returns zero rows to an outsider, writes refused even with the id | unit |
| ISO-3 | Second user opens the first user's vendor, vendor edit, bill: not found; `?vendor=` preselects nothing; attaching a file to their bill refused | auto |
| ISO-4 | Second user downloads the first user's file: 404; cross-site upload: 403 | auto (M4-A2), unit |
| ISO-5 | Second user searches for the first user's bank line, opens their rule: nothing, not found; their lines, rules and accounts can't be read or filed | auto (M5-I1), unit |

## Screens

A11Y-{S10,S11,S12,S12-report}@{1440,390} (`m6-*.spec.ts`); the six reports at 1440px (F11-H3) and 390px (F11-E7). Role users `viewer@` (reports only) and `staff@` (standard) are seeded into the demo company for role cases.

A11Y-{S02,S13,S16,S21,S24,S27,S39,S40,S40b,account}@{1440,390}, A11Y-{S05,S07,S08}@{1440,390} (`m5-*.spec.ts`), A11Y-{S18,S19,S20,S25,S26,S37}@{1440,390} (`m3-sales.spec.ts`), S17 and S22 scanned inside M3-C1 and M3-I2: one main landmark, no sideways scroll, axe clean. KBD-1: skip link works, focus ring visible.

## Manual checklist (can't be automated here)

You run these; tell me what you see and I'll file anything that fails.

- [ ] **M-1 Real email.** With Postmark set up: sign up with your own address. The confirm email arrives (not spam), the link works once, the second click says "expired or already used".
- [ ] **M-2 Reset from a phone.** Request a reset on desktop, open the email on your phone: the page works at phone width and signs other sessions out.
- [ ] **M-3 Stripe webhook end to end.** `stripe listen --forward-to localhost:3000/api/webhooks/stripe`, then `stripe trigger payment_intent.succeeded`: it's logged as ignored (no invoice metadata), not an error. Full card payments wait for the pay page (M7), including the declined card `4000 0000 0000 0002`.
- [ ] **M-4 OAuth.** Not built; nothing to test.
- [ ] **M-5 Screen reader.** Narrator (Win+Ctrl+Enter): create an invoice by keyboard alone. Every field is announced with its name, the line total is read, errors are read when Save is refused.
- [ ] **M-6 Slow and offline.** DevTools → Network → Slow 3G, save an invoice: the button shows it's working and nothing saves twice. Then Offline, Save: you see an error, not a silent nothing.
- [ ] **M-7 Daylight saving.** On 2027-03-14 (US spring forward) and 2026-11-01 (fall back), dates around midnight Chicago time on Sales and reports match the day you entered.
- [ ] **M-9 Invoice email in real inboxes.** With Postmark set up: send an invoice to your own Gmail and Outlook. It lands in the inbox, the PDF opens, the link works on your phone, Reply goes to you.
- [ ] **M-10 PDF look.** Open a sent invoice's PDF in Acrobat or Preview and in the browser: layout, page breaks on a 60-line invoice, totals on the last page.
- [ ] **M-11 Supabase Storage.** With your own `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and a private bucket: attach a receipt, download it (the address bar briefly shows your Supabase domain), delete it (gone from the bucket). Then a 10 MB PDF on the deployed site: expect it to fail until signed uploads are built (Vercel's 4.5 MB request cap).
- [ ] **M-12 Phone photo.** On your phone, open a saved expense, tap the drop zone, take a photo: it attaches (JPEG or HEIC).
- [ ] **M-13 Your own bank's files.** Download a month from each of your banks as CSV and as QFX/OFX and upload both: the columns are guessed right (or say which were wrong), dates and signs read correctly, and the second format adds nothing new. Card statements especially: are charges shown as money out?
- [ ] **M-14 Reconcile a real statement.** With last month's statement for one of your accounts (after uploading that month on Banking): reconcile it in Ledger. Does the beginning balance match the statement? How many lines did you have to tick by hand? Did anything not fit?
- [ ] **M-15 Reports against your accountant's numbers.** Run P&L (both bases), balance sheet and A/R aging for a period your accountant already closed. Note any line that differs.
- [ ] **M-16 Print to PDF.** Print the P&L, the general ledger for a busy month, and a reconciliation report to PDF from Edge or Chrome: no app header or sidebar, tables not cut off, page breaks acceptable.
- [ ] **M-17 CSV in Excel and Google Sheets.** Open an exported general ledger: accents and emoji are right, amounts are numbers (they sum), dates are dates.
- [ ] **M-8 Visual pass.** Look over `replica/clone-screens/` at both widths for anything clipped or overlapping.
