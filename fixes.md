# What to fix: QuickBooks Online users, in their own words

Collected 2026-12-04 by /replica-entrepreneur. Ranked by `reviews.py` (`feedback.md`), with themes edited for accounting (`themes.json`).

## The sample, and its limits

**537 reviews from 2 sources.**

- **App Store: 500 reviews.** These are the 500 most recent US reviews of "Intuit QuickBooks for Business" (id 584606479), dated 2026-06-24 to 2026-12-02. They came from Apple's public customer-reviews RSS feed (10 pages of 50).
  - Ratings: 240 one-star, 52 two-star, 59 three-star, 20 four-star and 129 five-star.
  - Lifetime, the app averages 4.7 from about 282,000 ratings. The recent feed is far more negative than that, and this sample is the recent feed, not the lifetime picture.
- **Hacker News: 37 comments.** These came from the public Algolia API, 2022 to 2026. They were the comments, out of 267 that mention QuickBooks, that describe first-hand use. The other 230 only mentioned it in passing (market share, job posts, product pitches), and I set them aside by reading them.
- **Not collected:**
  - Reddit: its API needs an app registered under your account.
  - G2, Capterra and Trustpilot: their terms forbid automated collection.
  - Google Play: there's no public review feed.
  To add them, read the pages yourself and paste rows into `reviews.csv` (source, url, date, rating, text), then rerun `reviews.py`.

**Two biases to keep in mind:**
1. **Most App Store reviews are about the phone app.** Ledger is a web app with no phone app yet. "It won't open" and "it crashes" are complaints about Intuit's phone app. The lesson Ledger can use is "fast and dependable", not those specific bugs.
2. **Hacker News leans technical.** Its readers care more about owning and exporting their data than most small-business owners do.

Every quote below is copied exactly, and the script checked each one against `reviews.csv`. App Store links point to the feed page the review was on. The feed moves as new reviews arrive, so `reviews.csv` also keeps each review's Apple id. Spelling is as the reviewer wrote it.

[AS1]: https://itunes.apple.com/us/rss/customerreviews/page=1/id=584606479/sortBy=mostRecent/json
[AS2]: https://itunes.apple.com/us/rss/customerreviews/page=2/id=584606479/sortBy=mostRecent/json
[AS3]: https://itunes.apple.com/us/rss/customerreviews/page=3/id=584606479/sortBy=mostRecent/json
[AS5]: https://itunes.apple.com/us/rss/customerreviews/page=5/id=584606479/sortBy=mostRecent/json
[AS6]: https://itunes.apple.com/us/rss/customerreviews/page=6/id=584606479/sortBy=mostRecent/json
[AS7]: https://itunes.apple.com/us/rss/customerreviews/page=7/id=584606479/sortBy=mostRecent/json
[AS8]: https://itunes.apple.com/us/rss/customerreviews/page=8/id=584606479/sortBy=mostRecent/json
[AS9]: https://itunes.apple.com/us/rss/customerreviews/page=9/id=584606479/sortBy=mostRecent/json
[AS10]: https://itunes.apple.com/us/rss/customerreviews/page=10/id=584606479/sortBy=mostRecent/json

## 1. What they hate

Counts are reviews matching the theme's keywords in `themes.json`. "Low" means 1 or 2 stars.

1. **It's slow and unreliable.** "Bugs and crashes" has 116 reviews and "Slow, laggy, heavy" has 81, across 2 sources, averaging 1.6 stars. On the App Store it's almost all the phone app taking minutes to open. On Hacker News it's the website.
   - "I don’t want AI. I want a quicker loading app." (App Store, 1★, 2026-07-01) [AS10]
   - "noticeable delays when typing in many input fields" (Hacker News, 2023-06-28) https://news.ycombinator.com/item?id=36508295
2. **Price rises.** "Price and paywalls" has 57 reviews, plus 17 on upsells and forced upgrades and 22 on billing and cancelling, across 2 sources. These go to `/replica-launch`.
   - "it seems every 6 months we are hiking the price." (App Store, 1★, 2026-07-06) [AS9]
   - "they’ll start you at $99 a month then once you’re in, they charge you more." (App Store, 1★, 2026-07-29) [AS8]
3. **Mileage tracking stops without telling you.** 45 reviews (35 low) across 2 sources.
   - "It doesn’t tell you that it’s not tracking mileage anymore, it just stops." (App Store, 1★, 2026-08-18) [AS6]
   - "I missed out on hundreds of dollars worth of expenses" (App Store, 1★, 2026-07-12) [AS8]
4. **Changes nobody asked for.** 56 reviews across 2 sources, counted once each, in five overlapping themes:
   - **AI and automation that act on their own:** 21 reviews, App Store only, so thin on its own.
   - **A redesign that made it worse:** 17.
   - **Ads:** 9.
   - **Upsells:** 17.
   - **Notifications:** 6.

   These are the most specific complaints in the sample. Reminders went to customers unasked, a stern tone was picked by default, invoices were marked paid on their own, and popups interrupted work to sell upgrades.
   - "a recent update started sending out reminders, harassing our customers completely against our will without even mentioning anything" (App Store, 1★, 2026-08-07) [AS7]
   - "It absolutely pre selects the tone of reminder invoices without asking" (App Store, 3★, 2026-10-17) [AS2]
   - "when I make an invoice it automatically markes them as paid by itself and I have to go in a delete the payment" (App Store, 3★, 2026-11-17) [AS1]
   - "Intuit, interrupts every simple task with endless promotional offers to upgrade your subscription" (App Store, 1★, 2026-08-21) [AS5]
   - "I want buttons in the same place that do the same thing every time." (App Store, 2★, 2026-10-07) [AS3]
5. **Receipts don't upload, or don't stay attached.** 32 reviews (23 low) across 2 sources.
   - "snap receipts will appear to link to transactions, but the link will disappear and not save once the page is exited" (App Store, 2★, 2026-07-19) [AS8]
   - "95% of the time there’s an error trying to upload my receipts, which is pretty much all I need the app for." (App Store, 1★, 2026-07-05) [AS9]
6. **Support is a bot or a long hold.** 22 reviews across 2 sources. This is a business choice, not a feature.
   - "we have ai that doesnt know its own site and bot representatives" (App Store, 1★, 2026-07-21) [AS8]
7. **You can't really leave.** "Can't leave: export, migration and lock-in" has 20 reviews across 2 sources.
   - "QuickBooks export missed most of the work I had been putting into my books (receipts, invoices, and reconciliation)" (Hacker News, 2026-04-25) https://news.ycombinator.com/item?id=47905563
   - "I use Xero, having switched from Quickbooks which was fucking opaque." (Hacker News, 2024-01-07) https://news.ycombinator.com/item?id=38903620
8. **Payouts held by QuickBooks' own card processing.** 6 reviews, App Store only, so thin. Ledger takes payments through your own Stripe account, so this one is Stripe's to answer, not ours.
   - "QuickBooks is holding over $20,000.00 after customer paid ACH!" (App Store, 3★, 2026-06-25) [AS10]

## 2. What is missing

1. **The phone app can't do what the website can.** 19 reviews across 2 sources, and 36 more about phone reliability generally. Ledger works on phone browsers at 390px, but there's no app and no offline mode.
2. **Search and complete lists.** 10 reviews, App Store only, so thin. Lists showing only vendors A to F, a search that doesn't find things, estimates in no particular order.
   - "Only A through F are in the drop down list." (App Store, 2★, 2026-06-29) [AS10]
   - "Plus the search feature is terrible." (App Store, 2★, 2026-07-01) [AS10]
3. **Mileage reports for any period.** Part of the 45 mileage reviews.
   - "We need to be able to see the mileage reports by month/quarter/year on the app" (App Store, 1★, 2026-09-29) [AS3]
4. **Adding a receipt while entering the expense.** Thin. Ledger has done this since the attachments build (cf6ab62).
   - "You can no longer add receipts or dates while you input." (App Store, 1★, 2026-08-04) [AS7]
5. **Math in amount fields.** 1 review, so thin, but cheap.
   - "i can’t understand why price entry doesn’t allow simple add/subtract/multiply/divide" (App Store, 1★, 2026-07-15) [AS8]
6. **Release notes that say what changed.** 1 review, so thin.
   - "you can actually say what changed in an app changing, it’s not difficult." (App Store, 1★, 2026-07-15) [AS8]
7. **Seeing which customers pay on AutoPay and which get paper invoices.** 1 review, so thin.
   - "Without going through customers individually, I don’t know who is on AutoPay and who still needs a paper invoice mailed every month." (App Store, 1★, 2026-08-18) [AS6]

## 3. What is unsolved

1. **Sole proprietors moved off Self-Employed.** 12 reviews across 2 sources. Intuit retired its Self-Employed app, and these users were moved to a plan they find harder and more expensive. They want simple things: business or personal, mileage, receipts, a total for taxes.
   - "For years I had used the QuickBooks Self Employed app and then out of the blue QuickBooks discontinued the product." (App Store, 1★, 2026-10-09) [AS2]
   - "I absolutely hate paying $15/mo for an app that allows me to swipe left/right to sort my credit card charges into business vs. personal." (Hacker News, 2023-05-30) https://news.ycombinator.com/item?id=36128933
2. **Owners who want to understand and keep their own books.** About 6 reviews, Hacker News only, so thin.
   - "the whole appeal of using hledger has been that I understand everything that's happening" (Hacker News, 2026-12-04) https://news.ycombinator.com/item?id=50760468
   - "got tired of the monthly cost, the slow UI, and having all my financial data on someone else's servers" (Hacker News, 2026-03-16) https://news.ycombinator.com/item?id=47405569
3. **Bookkeepers working across many clients.** 4 reviews across 2 sources, so thin, but each one is a buyer with many clients.
   - "I am a bookkeeper and have multiple clients." (App Store, 1★, 2026-12-01) [AS1]
   - "Seems most accountants and bookkeepers I have spoken to hate it" (Hacker News, 2025-01-10) https://news.ycombinator.com/item?id=42656176

## Fix plan

Picked by evidence times how cheaply Ledger can do it. Each one is a row in `features.csv` with `original` set to `no`.

| # | fix | size | skill | evidence |
| --- | --- | --- | --- | --- |
| 1 | **Nothing happens without you.** Nothing emails a customer, changes a transaction or marks something paid unless you set it up, and each automatic action is shown and can be undone. Build invoice reminders this way: off until you turn them on, per customer, with your wording shown before the first one goes out, never for drafts. | M | /replica-build | Changes nobody asked for, 56 across 2 (AI and automation alone: 21, App Store only) |
| 2 | **No ads or upsell popups inside the app**, written down as a rule and checked by a test that fails on any promotional banner or modal. Ledger already has none, so the cost is keeping it that way. | S | /replica-build, /replica-brand (voice) | ads 9, upsells 17, promotions in "changes nobody asked for" |
| 3 | **Export everything, any time.** One download with every transaction and its lines, contacts, products, the chart, reconciliations, the audit log and every attached file. Plain CSV plus the files, in a layout Ledger can import back. | M | /replica-build | lock-in 20 across 2 |
| 4 | **Receipts that stay attached.** A receipt inbox: drop or photograph receipts first, then attach them to a bank line or transaction later. Today a file left unattached can only be deleted. On a phone, offer the camera directly. Every attach and remove is in the audit log. | M | /replica-build | receipts 32 across 2 |
| 5 | **A mileage log that can't stop silently.** Trips entered by hand or imported from a tracker app's CSV. The deduction at the standard rate, and a report by month, quarter or year. No background tracking to fail. | M | /replica-build | mileage 45 across 2 |
| 6 | **Fast, measured.** A performance budget (each main screen usable within a second on a mid-range phone over 4G, and no lag while typing) checked in the test suite. | S to M | /replica-test | slow 81 and bugs 116 across 2 (mostly the phone app); "delays when typing" on HN |
| 7 | **Search that finds everything,** and pickers that search every name, never a cut-off list. Global search is already a should-have; this adds a test with 2,000 vendors. | M | /replica-build | search and lists 10, App Store only, thin |
| 8 | **Math in amount fields** (`12.50*3` becomes 37.50 when you leave the field) and **plain release notes** in the app. | S | /replica-build | 1 review each, thin, but nearly free |

**For `/replica-launch`, not the product:** price rises (57), surprise charges and cancelling (22), "It’s 2026 why does one need to call to upgrade subscription smfh" (App Store, 1★, 2026-11-02) [AS2], and support (22). The launch answers are self-serve upgrade and cancel, a price held for existing customers, and a human answering email.

## Positioning

**A. The steady one** (recommended)
> For small-business owners who are tired of accounting software that changes under them, sells to them and acts without asking, Ledger keeps your books where you left them: no ads, no surprise automation, nothing sent to a customer unless you said so, and everything exportable whenever you want to leave.
> Evidence: changes nobody asked for, 56 reviews across 2 sources (40 of them 1 or 2 stars), plus lock-in, 20 across 2.

**B. For sole proprietors**
> For freelancers and sole proprietors who were moved off a simple app onto a bigger, pricier one, Ledger does the few things you need (business or personal, receipts, mileage, a number for taxes) and nothing else.
> Evidence: sole proprietors moved off Self-Employed, 12 across 2; mileage, 45 across 2; receipts, 32 across 2.

**C. Your books, your data**
> For owners who want to understand their books and keep them, Ledger shows plainly what every number is made of and exports all of it, receipts included, in one click.
> Evidence: lock-in, 20 across 2; understanding and ownership, about 6, Hacker News only (thin).

**Recommendation: A.** It has the most evidence that matches something specific and recent. It's also the cheapest promise to keep: Ledger already has no ads or popups and sends nothing without being asked, and fixes 1 to 3 make it provable. B is a strong second, but it needs the mileage log and a simpler sole-proprietor setup first. If B wins, it makes a good later landing page for that audience. Don't use QuickBooks' name in your app name, ads or store listing. Whether to publish a factual comparison page is a question for a lawyer.
