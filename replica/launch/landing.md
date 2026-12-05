> **2026-12-05:** Levelstone is completely free. The built page (`app/src/app/welcome/page.tsx`) now says "Free. No card needed.", shows one $0 card in Pricing, and answers "Is it really free?", bank connections and card payments in the FAQ. The plan prices below are out of date and kept only as the first draft.

# Landing page

**Free beta first (decided 2026-12-05).** The page invites people to join the free beta. Prices are shown as what comes after it, with the promise of 30 days' email notice and a choice before any charge. The trial wording below was the pre-beta plan; the page now says "Join the free beta" and "Free during the beta. No card needed.", and the FAQ has "What happens when the beta ends?" and "How do I leave?" in place of the price-rise and cancel questions. The footer links to `/privacy` and `/terms`.

Built at `/` for signed-out visitors (`app/src/app/welcome/page.tsx`, shown through a rewrite in `src/proxy.ts`). The copy is in the voice from `brand.md`: steady, plain, straight. Every claim below was checked against what the app does today (2026-12-05). Anything not built yet is marked "coming" on the page or left off.

**Proof section: none.** There are no users yet, so there are no testimonials, counts, ratings or logos. Add real beta users' words later, with their written permission. Reviewers of other products are research, never testimonials.

## 1. Hero

- **Headline:** Bookkeeping that stays where you left it.
- **Under it:** Invoices, bills, bank lines and reports for a small business. No ads, no upgrade popups, and nothing sent or changed unless you did it.
- **Button:** Start your free 30 days. Under it: "No card needed. Then $15 a month."
- **Screenshot:** the real Home screen with demo data (`app/src/app/welcome/home.png`, a copy of `clone-screens/S02.png`; retake it when Home changes). The company is fictional.

## 2. The problem

Paraphrased from the research themes, not quoted:

- **Software that changes under you.** Buttons move, new "smart" features act on your books, reminders go to customers you never set up, and the product you pay for keeps asking you to pay for more.
- **Prices that only go up.** A low first few months, then a bigger bill, then another.

## 3. How it works

1. **Bring in your bank lines.** Upload a statement (CSV, OFX, QFX or .qbo). Each line waits for you, unless a rule you made files it.
2. **Send invoices, enter bills.** Attach receipts as you go. Nothing goes to a customer until you press Send.
3. **Reconcile and read your reports.** Profit and loss, balance sheet, aging and the ledger, on cash or accrual, exported to CSV.

## 4. Features, led by the fixes

| feature | the fix it answers | status today |
| --- | --- | --- |
| Nothing happens without you: no automatic emails, reminders or changes. Every save says what changed, and what didn't. | changes nobody asked for (56 reviews) | built (no automation exists that could act on its own) |
| No ads, no upsell popups. Every feature is in every plan. | changes nobody asked for; price and paywalls (57) | built; the guard test is coming (fix 2) |
| Receipts that stay attached: on any invoice, bill, expense, payment, journal entry or transfer; on sales and purchase forms, also while you're still filling them in. | receipts (32) | built |
| A clear record: an audit log of every change, voids that keep the record, and a closing date with a password. | can't leave or understand it (20) | built |
| Export everything in one download. | lock-in (20) | **coming before launch** |
| A mileage log you control. | mileage (45) | coming |

Parity features (the price of entry), listed once below the fixes:
- invoices with PDF and a customer link;
- payments and deposits;
- bills and pay bills;
- expenses, checks and card charges;
- bank upload with rules and matching;
- reconciliation;
- journal entries;
- P&L, balance sheet, aging, ledger and trial balance;
- roles from owner to reports-only.

## 5. Pricing

The table from `pricing.md`: Solo $15 a month ($150 a year) and Team $35 a month ($350 a year), with a 30-day trial and no card. Then: "No introductory discount: the price you see is the price you pay. Before any price rise, you get at least 60 days' notice by email." That's the softer commitment; switch it to the price lock if you choose it.

## 6. FAQ

- **Can I bring my books over from the software I use now?**
  - Bank statements: yes, as CSV, OFX, QFX or .qbo.
  - Customers, vendors, products and your chart of accounts: by hand for now. A CSV import is coming.
  - Old transactions: start Levelstone from a date, with opening balances for what customers and vendors owe.
- **Is there a phone app?** Not yet. Levelstone works in your phone's browser, sized for a phone.
- **Does it connect to my bank automatically?** Not yet. Upload a statement from your bank's website; a direct connection is planned.
- **Can my accountant get in?** The accountant role is built and free on every plan. Inviting people from the app is coming before launch.
- **Will my price go up?** Not without at least 60 days' notice by email, and never because of a "first months" discount ending. There isn't one.
- **How do I cancel?** In Settings, with one button. You can still read and export your books for 90 days.
- **Does it do payroll or sales tax returns?** No. Payroll stays with your payroll provider; record it with a journal entry. Sales tax is planned.

## 7. Final call to action

- **Headline:** Your books, kept steady.
- **Button:** Start your free 30 days. Plus a "Sign in" link.
