# Recon map: QuickBooks Online (web + iOS/Android companion)

Scope: full small-business bookkeeping. Chart of accounts and a double-entry ledger, bank feeds and categorization, sales (estimates, invoices, payments, deposits), purchases (expenses, bills, bill pay), journal entries, reconciliation, sales tax, closing the books, and the core reports (P&L, balance sheet, cash flow, A/R and A/P aging, general ledger). The mobile slice covers receipt capture, mileage, invoicing on the go, and reviewing bank transactions.
For: the user's own business. Single company, a few users, no resale. Multi-tenant, plan tiers, and billing for the clone itself are out.
Date: 2026-12-02
Method: public sources only (clean room). No account use, no scraping, no bundles, no network logs. The Intuit QBO terms prohibit reverse engineering and scraping. In the part of the terms I read (the first ~100k of ~405k characters), I found no explicit "no competing product" clause, but the user chose public-only anyway.

## Sources

| # | source | URL | notes |
| --- | --- | --- | --- |
| 1 | pricing page | https://quickbooks.intuit.com/pricing/ | 5 tiers (Free, Simple Start, Essentials, Plus, Advanced). Shows which features are gated where: reconciliation automation, budgets, projects, inventory, and classes/locations are Plus+. |
| 2 | terms of service (US QBO) | https://www.intuit.com/legal/terms/en-us/quickbooks/online/ | prohibited uses: reverse engineering, scraping, AI training |
| 3 | app store listing (iOS) | https://apps.apple.com/us/app/quickbooks-accounting/id584606479 | mobile pitch: receipts, mileage, invoices, card payments, cash flow, 4.7 from 282K ratings |
| 4 | help: categorize bank transactions | https://quickbooks.intuit.com/learn-support/en-us/banking/match-and-categorize-your-downloaded-bank-transactions/00/262536 | For review / Categorized / Excluded, match vs categorize |
| 5 | help: bank rules | https://quickbooks.intuit.com/learn-support/en-us/banking-topics/how-to-set-and-use-banking-rules-for-downloaded-transactions/00/186468 | rule conditions and auto-apply; no rules allowed on Uncategorized accounts |
| 6 | help: download, match, categorize | https://quickbooks.intuit.com/learn-support/en-us/bank-feeds/download-match-and-categorize-your-bank-transactions-in/01/185637 | pending transactions are not downloaded |
| 7 | help: reconcile an account | https://quickbooks.intuit.com/learn-support/en-us/help-article/statement-reconciliation/reconcile-account-quickbooks-online/L3XzsllsK_US_en_US | statement date and ending balance, difference to zero, Finish now |
| 8 | help: fix reconciliation issues | https://quickbooks.intuit.com/learn-support/en-us/help-article/statement-reconciliation/fix-issues-end-reconciliation-quickbooks-online/L3mZimyAb_US_en_US | finishing with a difference posts an adjusting entry; Edit info |
| 9 | education PDF: banking chapter | https://www.intuit.com/oidam/intuit/ic/en_ca/content/Intuit-education-program-ca-qbo-ch6-banking-in-quickbooks-online.pdf | full walkthrough of banking screens (CA edition) |
| 10 | public API: overview | https://developer.intuit.com/app/developer/qbo/docs/learn/explore-the-quickbooks-online-api | API entities map one to one to UI forms and lists |
| 11 | public API: SDK entity reference | https://static.developer.intuit.com/sdkdocs/qbv3doc/ippphpdevkitv3/entities/content.html | entity list: Account, Attachable, Bill, Class, CompanyInfo, CreditMemo, Customer, Employee, Estimate, Invoice, Item, Payment, PaymentMethod, Preference, Purchase, PurchaseOrder, SalesReceipt, TaxCode, TaxRate, Term, TimeActivity, Vendor |
| 12 | public API: field definitions | https://developer.intuit.com/app/developer/qbo/docs/learn/learn-basic-field-definitions | Id, SyncToken, MetaData conventions |
| 13 | marketing site | https://quickbooks.intuit.com/ | positioning: "books, invoices, bills, cash flow in one place" |
| 14 | the user's own account | n/a | not used (public sources only) |
| 15 | public walkthrough videos | not yet consulted | worth watching for click counts before /replica-build |

Note: the developer docs pages render client-side, so field-level detail below comes from the public entity reference plus general knowledge of the published API. Rows marked `medium` or `guess` should be checked against the API Explorer by hand before the schema is final.

## Core loop

Money moves in the bank. The bank feed shows each transaction. The owner categorizes or matches it, and every transaction posts balanced debits and credits to the chart of accounts. Each month the owner reconciles against the statement and trusts the P&L and balance sheet that come out. Invoices (money in) and bills (money out) feed the same ledger.

## Screens

Web unless marked (mobile).

| ID | screen | route / how to reach | purpose | key components | states seen |
| --- | --- | --- | --- | --- | --- |
| S01 | Company setup wizard | first sign-in | business name, industry, entity type, start date, what you'll use it for, connect a bank | stepper, select, radio cards, skip link | each step, skipped, error |
| S02 | Home dashboard | left nav: Home | cash position at a glance | widget cards (bank balances, P&L, expenses donut, invoices status bar, sales chart), task list, date-range picker | empty (new company), filled, bank disconnected |
| S03 | Global "+ New" menu | top-left button, any page | create any transaction | mega-menu in 4 columns (Customers, Vendors, Employees, Other) | open, recent |
| S04 | Global search | magnifier in top bar | find transactions, contacts, amounts | search input, recent list, advanced search filters | empty, results, no results |
| S05 | Bank transactions | Transactions > Bank transactions | review the downloaded feed | account cards carousel (bank vs book balance), tabs For review / Categorized / Excluded, table with expandable row editor, batch actions, filter | empty (no bank), syncing, filled, error (connection broken), all reviewed |
| S06 | Connect bank | S05 "Link account" / S01 | link a bank via an aggregator | bank search, aggregator OAuth popup, account picker with account type mapping, history start date | searching, auth error, MFA, success |
| S07 | Upload transactions | S05 "Upload from file" | import CSV/QFX/OFX | file drop, column mapper, preview table, account picker | invalid file, mapping, preview, done |
| S08 | Bank rules | Transactions > Rules | auto-categorize | rules table (priority order, drag), rule modal (conditions on description/amount/bank text, then set category/payee/class, auto-confirm toggle) | empty, filled, conflicting rule |
| S09 | Receipts | Transactions > Receipts | uploaded and emailed receipts | upload drop, forwarding email address, review list (extracted vendor/date/amount), match to a bank transaction | empty, processing, needs review, matched |
| S10 | Reconcile start | Transactions > Reconcile | choose an account and enter statement info | account select, beginning balance (read-only), ending balance, ending date, history link, resume banner | first time, in progress (resume) |
| S11 | Reconcile workspace | S10 Start | tick off cleared items | summary bar (statement ending balance, cleared balance, difference), tabs Payments / Deposits / All, checkbox table, Edit info, Finish now / Save for later | difference ≠ 0, difference = 0, finish-with-difference warning |
| S12 | Reconciliation history | S10 "History by account" | past reconciliations and their reports | table with view report / undo (accountant only) | empty, filled |
| S13 | Chart of accounts | Accounting > Chart of accounts | list every account | table (name, type, detail type, QB balance, bank balance), action menu (run report, edit, make inactive, view register), filters | default seeded list, filled, inactive shown |
| S14 | Account form | S13 New / Edit | create or edit an account | account type select, detail type select with help text, name, number, parent ("sub-account of"), opening balance + as of | validation error, sub-account |
| S15 | Account register | S13 View register | ledger lines for one account | running balance table, inline edit row, reconcile status column (C / R), filters | empty, filled, reconciled lock warning |
| S16 | Customers list | Sales > Customers | find customers and what they owe | money bar (estimates, unbilled, overdue, open, paid last 30 days, clickable filters), table, batch actions (statements, email) | empty, filled, filtered |
| S17 | Customer detail | S16 row | one customer's history | header with open/overdue totals, tabs Transactions / Statements / Details, New transaction dropdown | no transactions, filled |
| S18 | Customer form | S16 New / inline "+ Add new" | contact record | slide-over form: name, company, display name, email(s), phone, billing/shipping address, terms, payment method, tax exemption, opening balance, notes, attachments | validation, duplicate display name |
| S19 | Products & services | Sales > Products & services | items to sell and buy | table (name, SKU, type, price, cost, qty on hand), low/out-of-stock filter cards | empty, filled |
| S20 | Product/service form | S19 New | define an item | type picker (inventory, non-inventory, service, bundle), name, SKU, category, sales description/price/income account, purchase description/cost/expense account, taxable, qty/as-of/reorder point (inventory) | per type |
| S21 | Invoice form | + New > Invoice | bill a customer | customer combobox (inline add), email, terms → due date, invoice date, number, line table (item, description, qty, rate, amount, tax), discount, sales tax, totals, message, attachments, Save / Save and send / Review and send, recurring toggle | new, draft, sent, partially paid, paid, overdue, voided |
| S22 | Invoice customer view | public link in the email | the customer views and pays | invoice render, pay button (card/ACH), download PDF, paid state | unpaid, paid, overdue, voided |
| S23 | Estimate form | + New > Estimate | quote | same layout as S21 plus expiration date and status (pending/accepted/closed/rejected), Create invoice action | pending, accepted, converted |
| S24 | Receive payment | + New > Receive payment / invoice "Receive payment" | apply money to open invoices | customer, date, method, reference no, deposit to (bank or Undeposited Funds), amount received, open invoices checklist with payment column, credits section, unapplied amount | auto-apply, overpayment, credit applied |
| S25 | Sales receipt | + New > Sales receipt | sale paid at once | like S21 with payment method and deposit to | new, saved |
| S26 | Credit memo / Refund receipt | + New | reduce what is owed / refund money | like S21; refund adds "refund from" account | applied, unapplied |
| S27 | Sales transactions list | Sales > All sales / Invoices | every sales document | filter by type/status/date, status pills, batch actions (send, print, mark sent) | empty, filled |
| S28 | Vendors list | Expenses > Vendors | who you pay | money bar (POs, overdue, open bills, paid last 30 days), table | empty, filled |
| S29 | Vendor detail | S28 row | one vendor's history | like S17; 1099 tracking flag | empty, filled |
| S30 | Bill form | + New > Bill | money owed to a vendor | vendor, mailing address, terms, bill date, due date, bill no, category details table (account, description, amount, billable, customer, class), item details table, attachments | open, partially paid, paid |
| S31 | Pay bills | + New > Pay bills | pay many bills at once | payment account, payment date, filters, bill checklist with payment amount and credits applied, totals | none due, selected, insufficient funds warning |
| S32 | Expense / Check / CC charge | + New > Expense / Check | money already spent | payee, payment account, date, method, ref/check no, category and item tables, attachments, print check | new, saved |
| S33 | Vendor credit | + New > Vendor credit | refund or credit from a vendor | like S30 | applied, unapplied |
| S34 | Purchase order | + New > Purchase order | order from a vendor (Plus) | like S30 plus ship-to and status open/closed, copy to bill | open, closed, partially received |
| S35 | Journal entry | + New > Journal entry | manual adjustment | date, journal no, line table (account, debit, credit, description, name, class), debit/credit totals, imbalance error, adjusting-entry flag | balanced, unbalanced error |
| S36 | Transfer | + New > Transfer | move money between accounts | from, to, amount, date, memo | saved |
| S37 | Bank deposit | + New > Bank deposit | group Undeposited Funds into one deposit | account, date, select existing payments checklist, add funds lines, cash back, total | nothing pending, selected |
| S38 | Recurring transactions | Settings > Recurring transactions | templates on a schedule | list (template name, type, interval, next date), template editor (type scheduled/reminder/unscheduled, interval, start/end, days in advance) + transaction form | empty, filled, paused |
| S39 | Reports centre | Reports | find a report | tabs Standard / Custom / Management, grouped report list, favourites star, search | default |
| S40 | Report view | S39 report | read and slice numbers | header (date range, accounting method cash/accrual, display columns by month/class/customer, compare previous period), Customize side panel (rows/columns, filters, header/footer), collapsible rows, drill-down links to transactions, export PDF/Excel, email, save customization | loading, no data, filled, drilled-down |
| S41 | Sales tax centre | Taxes > Sales tax | what is owed by agency and period | returns list (period, agency, due date, amount, status), View return → adjust → record payment | not set up, due, overdue, filed |
| S42 | Sales tax setup | S41 first visit | agencies, rates, and nexus | address-based automatic rates, or manual: agency + rate + combined rates, filing frequency, start date | not set up, configured |
| S43 | Account and settings | gear > Account and settings | company and preferences | tabs Company (name, address, EIN, logo), Usage, Sales (form content, terms, deposits, discounts, shipping, late fees, reminders), Expenses (bills/expenses, POs), Payments, Advanced (fiscal year start, accounting method, close the books + closing date + password, numbering, currency, time zone, automation toggles) | read, editing section, saved |
| S44 | Custom form styles | gear > Custom form styles | invoice/estimate templates | template list, designer (Design / Content / Emails tabs), live preview, logo upload, colour, font, field toggles | default template, editing |
| S45 | Manage users | gear > Manage users | team access | users table (name, role, status), invite modal (role: admin, standard (all / limited / none), reports only, time tracking only), Accountants tab | invited, active, deleted |
| S46 | Audit log | gear > Audit log | who changed what | event table (date, user, event, name, amount, history link), filters, per-transaction diff | filled |
| S47 | Import data | gear > Import data | bring in data from CSV/Excel | entity picker (customers, vendors, accounts, products, invoices, bank data), upload, column mapping, preview with errors, import | mapping, errors, success |
| S48 | Budgets | Reports > Budgets (Plus) | plan vs actual | budget list, grid editor (accounts × months), subdivide by class/customer, prefill from last year | empty, editing |
| S49 | Projects | Projects (Plus) | job profitability | project list cards, project detail (overview income/costs/profit, transactions, time, reports tabs) | empty, filled |
| S50 | Classes / Locations | gear > All lists | tagging dimensions | simple list + modal | disabled in settings, empty, filled |
| S51 | All lists hub | gear > All lists | lists not in the main nav | link grid: COA, recurring, payment methods, terms, attachments, product categories, custom fields, tags | — |
| S52 | Attachments | All lists > Attachments | uploaded documents | table, upload drop, link to transaction | empty, filled |
| S53 | Time entry | + New > Single/Weekly time | record hours (billable) | employee/vendor, customer/project, service, billable rate, hours or start/end, weekly grid | entered, billed |
| S54 | Inventory qty adjustment | + New > Inventory qty adjustment | correct stock | adjustment date, account, item lines (current qty, new qty, change) | saved |
| S55 | Customer statements | + New > Statement | send statements | statement type (balance forward, open item, transaction), date range, customer checklist, preview | none eligible, preview |
| S56 | (mobile) Home | app launch | glance at cash and to-dos | balance cards, P&L snapshot, quick actions, alerts | empty, filled |
| S57 | (mobile) Receipt capture | camera button | photograph a receipt | camera, crop, auto-extracted fields review, match suggestion | capturing, extracting, review, matched |
| S58 | (mobile) Mileage | menu > Mileage | auto-track trips | trip list (unreviewed / business / personal), swipe to classify, trip detail map, auto-tracking toggle, IRS rate summary | tracking off, empty, filled, location permission denied |
| S59 | (mobile) Invoice create | + > Invoice | invoice on the go | customer picker, line items, signature capture, send | draft, sent |
| S60 | (mobile) Bank transactions | menu > Transactions | review the feed on a phone | card list with suggested category, accept / change | empty, filled |
| S61 | (mobile) Reports | menu > Reports | read P&L, BS | simplified report list and view, drill-down | loading, filled |

61 screens (55 web, 6 mobile).

## Flows

Click counts are estimated from help-article steps, not observed. Re-count when you watch a walkthrough.

```
F01 Owner sets up the company and connects a bank
    S01 wizard (5 steps) -> S06 connect bank -> S05 bank transactions (first sync)
    happy path clicks: ~14
    edge: skips bank connection, wrong account type mapped (savings as checking), MFA timeout,
          history start date before the business start date, opening balance missing

F02 Categorize a downloaded transaction
    S05 For review -> expand row -> pick category (and payee, class) -> Confirm
    happy path clicks: 3 (accept suggestion = 1)
    edge: matches an existing invoice payment or bill (Match instead of Add), split across
          categories, duplicate of a manual entry, transfer between own accounts, exclude
          personal spend, undo from the Categorized tab

F03 Create a bank rule from a repeat transaction
    S05 row -> "Create rule" -> S08 rule modal -> Save
    happy path clicks: 5
    edge: two rules match (priority wins), rule on an Uncategorized account (blocked),
          auto-confirm vs suggest only

F04 Create and send an invoice
    S03 + New -> S21 invoice -> pick customer -> add lines -> Save and send -> email preview -> Send
    happy path clicks: ~8
    edge: new customer inline, taxable vs non-taxable lines, discount, terms change the due
          date, no customer email, numbering collision, past closing date (password needed)

F05 Customer pays online and the money reaches the bank
    email -> S22 customer view -> pay -> payment recorded (S24 auto) -> Undeposited/clearing ->
    payout -> S05 matches the payout deposit
    happy path clicks: customer 3, owner 1 (match)
    edge: partial payment, payment failed, fee netted off the payout, invoice voided after the link was sent

F06 Record a cheque/cash payment and deposit it
    S17 or S21 Receive payment -> S24 -> deposit to Undeposited Funds -> S37 bank deposit -> S05 match
    happy path clicks: ~9
    edge: one payment across several invoices, overpayment becomes a credit, deposit of several
          cheques matching one bank line

F07 Estimate to invoice
    S23 estimate -> send -> mark accepted -> Create invoice -> S21 prefilled -> Save and send
    happy path clicks: ~7
    edge: partial (progress) invoicing, estimate expired, edited after acceptance

F08 Enter a bill and pay it
    S03 -> S30 bill -> Save; later S31 pay bills -> tick -> Save and print/Save
    -> S05 matches the payment when it clears
    happy path clicks: ~10
    edge: vendor credit applied, partial payment, bill with billable lines -> pushed to an invoice,
          paying from a credit card, a check number sequence

F09 Record an expense with a receipt (mobile)
    S57 capture -> review extracted fields -> match to the S60 bank line or create expense (S32)
    happy path clicks: ~4
    edge: OCR wrong amount or date, no matching bank line yet (stays in review), duplicate receipt

F10 Monthly reconciliation
    S10 pick account -> enter ending balance and date -> S11 tick cleared -> difference 0 -> Finish now
    -> S12 report
    happy path clicks: 4 + one per un-auto-ticked line
    edge: beginning balance doesn't match the last statement (a reconciled txn was edited or deleted),
          finish with a difference (adjusting entry posted), save for later and resume,
          undo a reconciliation, statement date before the last reconciliation

F11 Run the P&L, drill in, export
    S39 -> P&L -> S40 change the range and method -> click an amount -> transaction list -> back -> Export PDF
    happy path clicks: ~6
    edge: cash vs accrual differ, columns by month, compare previous year, empty period,
          customized report saved

F12 Post an adjusting journal entry
    S03 -> S35 -> lines -> Save
    happy path clicks: ~6
    edge: unbalanced (blocked), posting to A/R or A/P needs a name, dated in a closed period

F13 Close the books for a period
    S43 Advanced -> Close the books -> closing date + password -> Save
    happy path clicks: 5
    edge: later edits inside the period prompt for the password, the audit log records overrides

F14 Collect and file sales tax
    S42 setup -> S21 invoices charge tax -> S41 return due -> View -> adjust -> Record payment
    happy path clicks: ~6 at filing time
    edge: customer tax-exempt, several agencies, overpayment/credit, filing period change

F15 Track mileage (mobile)
    S58 auto-tracking on -> trip detected -> swipe business -> deduction totals
    happy path clicks: 1 per trip
    edge: location permission denied, phone off, a round trip, editing purpose and vehicle

F16 Set up a recurring invoice
    S21 -> Make recurring -> S38 template schedule -> Save template
    happy path clicks: ~6
    edge: end date, auto-send vs reminder, price change mid-schedule, customer made inactive

F17 Import customers or transactions from CSV
    S47 -> pick type -> upload -> map columns -> fix errors -> Import
    happy path clicks: ~6
    edge: bad dates, duplicate names, unknown account names

F18 Issue a credit memo or refund
    S03 -> S26 -> Save -> applied on the next S24 payment, or refund out of a bank account
    happy path clicks: ~6
    edge: credit larger than the open balance, refund to card

F19 Invite a user or an accountant
    S45 -> Add user -> role -> email -> Send; the invitee accepts by email
    happy path clicks: 5
    edge: invite expired, role downgrade, removing the last admin (blocked)

F20 Send customer statements
    S16 batch select -> Create statements -> S55 type and range -> preview -> Save and send
    happy path clicks: ~6
    edge: customer without email, zero balance excluded
```

20 flows.

## Components

| component | variants | states | used on |
| --- | --- | --- | --- |
| Button | primary, secondary, tertiary/link, danger, split (Save ▾) | default, hover, focus, disabled, loading | all |
| Top bar | company name, search, + New, help, notifications, gear, profile | — | all web |
| Left nav | collapsible groups (Home, Transactions, Sales, Expenses, Reports, Taxes, Accounting...), bookmarks | expanded, collapsed, active item | all web |
| Mega-menu (+ New) | 4 columns with links | open, closed | S03 |
| Transaction form shell | full-screen overlay with a header (type, number, balance due), footer action bar (Cancel, Clear, Print, Make recurring, More, Save ▾) | new, edit, voided banner, closed-period banner | S21, S23-S26, S30, S32-S37, S53-S54 |
| Line-item table | category lines, item lines; drag reorder, add lines, clear lines, add subtotal | empty row, editing, validation error | S21, S23-S26, S30, S32-S35 |
| Combobox with inline add | customer, vendor, account, item, class | typing, results, "+ Add new", no results | all forms |
| Date picker | single, range presets (This month, Last quarter, Custom) | open, invalid | forms, S40, S02 |
| Money input | positive only, debit/credit pair | formatted, invalid | forms, S10, S35 |
| Data table | sortable, selectable, expandable rows, inline-edit rows, pagination, column settings gear, batch actions bar | loading, empty, filled, row selected | S05, S13, S15, S16, S19, S27, S28, S46 |
| Money bar | segmented coloured bar with counts and totals, segments clickable as filters | filtered segment | S16, S28, S02 |
| Status pill | Draft, Sent, Viewed, Overdue, Paid, Partially paid, Deposited, Voided, Pending, Accepted | — | S21, S27, S41 |
| Tabs | underline | active | S05, S11, S17, S39, S43 |
| Account card carousel | bank balance vs book balance, pending count | connected, error, updating | S05 |
| Slide-over panel | right drawer | open, dirty-close confirm | S18, S40 customize |
| Modal | default, confirm, destructive | open | S08, S45, S50 |
| Toast / banner | success, info, warning, error | auto-dismiss | all |
| Difference widget | big number, goes green at zero | non-zero, zero | S11 |
| Report table | hierarchical rows with expand/collapse, totals, drill-down links, sticky header | loading, empty, filled | S40, S61 |
| Chart widgets | bar (sales), donut (expenses), line (cash flow) | empty, filled, loading | S02, S56 |
| File drop / attachments | drag and drop, list with preview | uploading, error, done | S07, S09, S21, S30, S32, S47, S52 |
| Stepper | horizontal, numbered | current, done | S01, S06, S07, S47 |
| Email preview modal | to/cc/subject/body + document preview | editing, sending | S21, S23, S55 |
| Settings section | read view with an edit pencil, edit view with Save/Cancel | read, editing | S43 |
| Empty state | illustration + one line + primary CTA | — | S05, S16, S19, S28, S38, S49 |
| (mobile) Swipe card | swipe left/right to classify | idle, swiping, done | S58, S60 |
| (mobile) Camera capture | shutter, crop guide | capturing, processing | S57 |
| (mobile) Bottom tab bar + FAB | — | active tab | S56-S61 |

## Inferred data model

Every transaction is a header plus lines that post balanced debits and credits to accounts. Reports are queries over the posted ledger lines.

```
Company     id, name, legal_name, ein, address, fiscal_year_start_month, accounting_method (accrual|cash),
            home_currency, closing_date, closing_password_hash, logo, industry, entity_type
            evidence: S01, S43 Company/Advanced, API CompanyInfo + Preferences
            confidence: high

User / Membership   user_id, company_id, role (admin|standard_all|standard_limited|reports_only|time_only|accountant),
            status (invited|active|removed)
            evidence: S45
            confidence: high

Account     id, name, number, account_type (Bank, Accounts Receivable, Other Current Asset, Fixed Asset,
            Other Asset, Accounts Payable, Credit Card, Other Current Liability, Long Term Liability,
            Equity, Income, Other Income, Cost of Goods Sold, Expense, Other Expense),
            detail_type, parent_id (sub-accounts), is_active, currency, description,
            system_role (undeposited_funds|retained_earnings|opening_balance_equity|uncategorized_*|sales_tax_payable|...)
            evidence: S13, S14, API Account (AccountType, AccountSubType, ParentRef, SubAccount)
            confidence: high (types), medium (system_role is my naming)

LedgerLine  id, txn_type, txn_id, account_id, date, debit, credit, name_type+name_id (customer|vendor|employee),
            class_id, location_id, memo, cleared_status (none|cleared|reconciled), reconciliation_id
            evidence: S15 register (C/R column), General Ledger + Journal reports, S11
            confidence: medium (the original's internal storage is not public; this is the standard design)

Customer    id, display_name (unique), company_name, given/family name, emails[], phone, billing_address,
            shipping_address, terms_id, payment_method_id, taxable, tax_exemption_reason, parent_id (sub-customer/job),
            notes, is_active, opening_balance, opening_balance_date
            evidence: S18, API Customer
            confidence: high

Vendor      id, display_name, company_name, contact fields, address, terms_id, tax_id, track_1099, account_no, is_active
            evidence: S29, API Vendor
            confidence: high

Employee    id, name, email, billing_rate (time tracking only; payroll out of scope)
            evidence: S53, API Employee
            confidence: medium

Item        id, name, sku, type (inventory|non_inventory|service|bundle|category), sales_desc, unit_price,
            income_account_id, purchase_desc, purchase_cost, expense_account_id, asset_account_id (inventory),
            qty_on_hand, qty_as_of, reorder_point, taxable, is_active, bundle_components[]
            evidence: S19, S20, API Item
            confidence: high

Term        id, name, due_days | day_of_month_due, discount_percent, discount_days
PaymentMethod id, name, type (cash|cheque|card|other)
Class / Location  id, name, parent_id, is_active
            evidence: S43 settings, S51, API Term / PaymentMethod / Class / Department
            confidence: high

TaxAgency   id, name, filing_frequency, start_date
TaxRate     id, agency_id, rate_percent, name
TaxCode     id, name, rate_ids[] (combined), taxable
TaxReturn   id, agency_id, period_start, period_end, due_date, tax_due, adjustments, status (open|filed|paid), payments[]
            evidence: S41, S42, API TaxAgency/TaxRate/TaxCode
            confidence: high (entities), medium (TaxReturn fields)

-- Sales transactions (each posts LedgerLines) --
Invoice     id, doc_number, customer_id, txn_date, due_date, terms_id, bill_email, billing/shipping address,
            lines[{item_id|description, qty, rate, amount, tax_code_id, class_id, service_date}],
            discount (amount|percent), tax_total, total, balance, status (draft|sent|viewed|partial|paid|overdue|voided),
            customer_memo, private_note, linked estimate_id, recurring_template_id, public_token, sent_at, viewed_at
            evidence: S21, S22, S27, API Invoice (Line, Balance, LinkedTxn)
            confidence: high
Estimate    same shape as Invoice + expiration_date, status (pending|accepted|closed|rejected), accepted_by, accepted_at
SalesReceipt like Invoice + payment_method_id, deposit_to_account_id
Payment     id, customer_id, txn_date, total, payment_method_id, ref_no, deposit_to_account_id,
            applications[{invoice_id|credit_memo_id, amount}], unapplied_amount
            evidence: S24, API Payment (Line.LinkedTxn)
            confidence: high
CreditMemo  like Invoice; remaining_credit
RefundReceipt like SalesReceipt; refund_from_account_id
Deposit     id, account_id, txn_date, lines[{payment_id | account_id+amount+name}], cash_back, total
            evidence: S37
            confidence: high

-- Purchases --
Bill        id, vendor_id, bill_no, txn_date, due_date, terms_id, category_lines[{account_id, amount, desc, billable,
            customer_id, class_id}], item_lines[...], total, balance, status
BillPayment id, vendor_id, pay_from_account_id, txn_date, check_no, applications[{bill_id|vendor_credit_id, amount}], total
Purchase    id, kind (expense|check|credit_card_charge|credit_card_credit), payee (vendor|customer|employee),
            account_id (bank or card), txn_date, payment_method_id, ref_no, category_lines[], item_lines[], total
VendorCredit like Bill
PurchaseOrder like Bill + ship_to, status (open|closed), linked bill_ids
            evidence: S30-S34, API Bill / BillPayment / Purchase / VendorCredit / PurchaseOrder
            confidence: high

-- Other --
JournalEntry id, doc_number, txn_date, is_adjusting, lines[{account_id, debit, credit, name, class_id, desc}]
            rule: sum(debit) = sum(credit); A/R and A/P lines need a name
Transfer    id, from_account_id, to_account_id, amount, txn_date, memo
TimeActivity id, worker (employee|vendor), customer_id, item_id (service), billable, hourly_rate, hours, txn_date, billed_invoice_id
InventoryAdjustment id, txn_date, adjustment_account_id, lines[{item_id, qty_delta}]
            evidence: S35, S36, S53, S54, API JournalEntry / Transfer / TimeActivity
            confidence: high (JE, Transfer, TimeActivity), medium (InventoryAdjustment)

-- Banking --
BankConnection id, provider (aggregator), institution, status (ok|needs_reauth|error), last_synced_at
BankAccountLink id, connection_id, external_account_id, account_id (COA), history_start_date
BankFeedTxn id, bank_account_link_id, external_id (dedupe), date, amount, description, bank_memo,
            status (for_review|categorized|excluded), suggestion {account_id, payee, rule_id, match_txn_ids[]},
            resolution {created_txn_type+id | matched_txn_ids[]}
            evidence: S05, help articles 4-6
            confidence: medium (fields), high (the three statuses)
BankRule    id, name, priority, applies_to (money_in|money_out), account_ids[], match (all|any),
            conditions[{field: description|bank_text|amount, op: contains|is|greater|less|..., value}],
            actions {txn_type, category_splits[], payee, class, memo}, auto_confirm
            evidence: S08, help article 5
            confidence: high
Reconciliation id, account_id, statement_end_date, beginning_balance, ending_balance, cleared_total,
            difference, adjustment_journal_id, status (in_progress|completed|undone), completed_by, completed_at
            evidence: S10-S12, help articles 7-8
            confidence: high

Attachable  id, file_url, file_name, mime, size, links[{txn_type, txn_id} | {entity_type, entity_id}], extracted_fields (receipts)
            evidence: S09, S52, API Attachable
            confidence: high
RecurringTemplate id, name, txn_type, template_payload (json), kind (scheduled|reminder|unscheduled),
            interval (daily|weekly|monthly|yearly + every_n + day), start_date, end_date, days_in_advance, next_run_at, auto_send
            evidence: S38
            confidence: high
Budget      id, name, fiscal_year, subdivide_by (none|class|location|customer), cells[{account_id, dimension_id, month, amount}]
Project     id, customer_id (projects are sub-customers in the API), status, dates
Trip        id, user_id, started_at, ended_at, start/end location, distance, purpose (business|personal|unreviewed), vehicle, notes
AuditEvent  id, user_id, at, entity_type, entity_id, action (create|edit|delete|void|login|closing_override), diff (json)
CustomFormStyle id, name, is_default, applies_to[], logo, colour, font, field_toggles (json), email_templates (json)
            evidence: S48, S49, S58, S46, S44
            confidence: medium (Trip, CustomFormStyle are guesses at fields; existence is high)
```

Relationships:
Company 1-n Account, Customer, Vendor, Item, every transaction.
Account 1-n Account (sub-accounts). Account 1-n LedgerLine.
Every transaction 1-n LedgerLine (posted on save, rebuilt on edit, reversed on void).
Customer 1-n Invoice / Estimate / SalesReceipt / Payment / CreditMemo. Customer 1-n Customer (sub-customers/projects).
Payment n-n Invoice (through applications). BillPayment n-n Bill.
Estimate 1-n Invoice (progress invoicing). PurchaseOrder 1-n Bill.
BankConnection 1-n BankAccountLink 1-1 Account (Bank or Credit Card). BankAccountLink 1-n BankFeedTxn.
BankFeedTxn n-1 created transaction, or n-n matched transactions.
Reconciliation 1-n LedgerLine (cleared lines of that account).
TaxAgency 1-n TaxRate n-n TaxCode. TaxAgency 1-n TaxReturn.
Any transaction 0-n Attachable. RecurringTemplate 1-n generated transactions.

Rules to carry into the schema:
- Every transaction's lines balance. Saving one is atomic: header plus ledger lines in one DB transaction.
- Nothing dated on or before `closing_date` changes without the closing password, and every override is written to the audit log.
- Editing or deleting a reconciled line warns the user and makes the next reconciliation's beginning balance stop matching. The clone should block this or require a confirmation.
- Cash-basis reports re-time income and expense to when the payment happened. Accrual uses the transaction date.
- Retained earnings is computed at year-end roll-over, not posted by hand.

## Feature matrix

See `features.csv`. Must: 46, should: 31, could: 16, skip: 12.

## Out of scope (cannot or should not be cloned)

- **QuickBooks Payments merchant processing and the card reader.** It is a regulated money transmitter with its own hardware. Use Stripe (online invoice pay, Tap to Pay) through official APIs instead.
- **Intuit's direct bank-feed partnerships.** Use a licensed aggregator (Plaid, MX, or Teller) with your own agreement. CSV/OFX upload always works as a fallback.
- **QuickBooks Checking / Money, Capital loans, Bill Pay ACH rails.** Each needs a banking licence or a partner bank. Pay bills outside the app and record the payment, or use a payments partner later.
- **Payroll and payroll tax filing.** This is a regulated tax service and outside the chosen slice. Record payroll by journal entry or import from a payroll provider.
- **1099 e-filing, income tax filing (TurboTax), and the Business Tax AI estimates.** These need IRS e-file authorization. Export a 1099 summary report instead.
- **Live Bookkeeping, Priority Circle, and phone support.** These are people, not software.
- **Intuit Intelligence insights built from 7M businesses' data, and the Business Network.** That data and network belong to Intuit. An LLM over your own books is fine.
- **The app marketplace and third-party integrations.** That partner network is out. Add your own integrations through official APIs.
- **QuickBooks branding, logos, illustrations, the green palette, help copy, and invoice template designs.** Rebuild them under your own brand (/replica-brand).
- **Multi-currency revaluation, consolidated multi-entity, and construction financials.** These are possible later, but out of the chosen slice.

## Size

Screens 61 (55 web + 6 mobile), flows 20, entities ~40.

Hard parts:
1. **A correct double-entry ledger and the reports on top of it.** Posting, editing and voiding without drift, cash versus accrual, sub-account roll-ups, retained-earnings roll-over, and reports that match to the cent.
2. **Bank feeds.** Aggregator onboarding, dedupe across re-syncs, suggestion and match logic against open invoices/bills/deposits, and rules.
3. **Reconciliation integrity and period locks.** Cleared/reconciled state, beginning-balance drift when history changes, undo, closing date with password, and the audit log.
4. Also: sales tax (rates by address, return periods), recurring scheduling, invoice PDFs and email deliverability, receipt OCR, and background GPS on mobile.

Size: **XL as scoped. Rescope it.** Recommended phasing for a single owner-operated business:
- Phase 1 (L, about a quarter): ledger, COA, customers/vendors/items, invoice + payment + deposit, expense + bill + bill payment, JE, transfer, CSV bank import with categorization and rules, reconciliation, close books, P&L/BS/GL/aging reports, audit log. Web only. (S01-S05, S07-S08, S10-S33, S35-S37, S39-S40, S43, S46)
- Phase 2 (M): aggregator bank feeds, online invoice pay via Stripe, recurring transactions, sales tax centre, form styles, statements, import.
- Phase 3 (M): mobile companion (receipts, mileage, invoice, review), budgets, projects, classes/locations, inventory.

Being for your own business helps: one company, no plan tiers, settings you can hard-code, and only the sales-tax rules of your own state.
