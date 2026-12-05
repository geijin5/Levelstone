# Pricing

Written 2026-12-05 by /replica-launch.

> **Decision, 2026-12-05: Levelstone is completely free.** No plans, no trial, no card, and no platform
> fee on the card payments businesses take from their customers (each business pays Stripe's own fee
> in its own Stripe account). The landing page, listing and terms say so. Everything below is kept as
> research in case that ever changes; the Solo and Team prices are not in use, and no Stripe products
> or prices need creating. Running costs (hosting, database, email, Plaid per connected item) are
> the operator's; check Plaid's pricing for your volume before opening the beta wider.

## What others charge

Each page was read on **2026-12-05** through a fetcher that summarises the page, so check the figures on the page itself before you quote them anywhere. Prices change, and all four run introductory discounts.

| product | plans, list price a month (US) | the intro offer | users | source |
| --- | --- | --- | --- | --- |
| The original | Free $0 (1 user); Simple Start $38; Essentials $85; Plus $140; Advanced $340 | 70% off for 3 months (banner: "Ends 12/07"); 30-day free trial | 1, 3, 5, 25 | https://quickbooks.intuit.com/pricing/ |
| Xero | Early $27 (20 invoices, 5 bills); Growing $59; Established $97 | 80% off for 3 months, with a code, first organisation only | not stated | https://www.xero.com/us/pricing-plans/ |
| FreshBooks | Lite $23 (5 clients); Plus $43 (50); Premium $70; Select by quote | 80% off for 3 months; yearly billing a further 10% off | **$11 a month for each extra team member** | https://www.freshbooks.com/pricing |
| Wave | Starter $0; Pro $19 a month or $190 a year | Pro at $9.50 for 3 months; the page dates it Dec 2025 to Jan 2026, so it may be stale | not stated | https://www.waveapps.com/pricing |

In this sample, every paid competitor opens with a 70 to 80% discount for three months, then charges list price. That's exactly the jump reviewers describe.

## What the original's reviewers said about price and billing

From `feedback.md` (537 reviews, App Store and Hacker News):

| theme | reviews | sources |
| --- | --- | --- |
| Price and paywalls | 57 | 2 |
| Billing, cancelling and refunds | 22 | 2 |
| Upsells, forced upgrades and price rises | 17 | 2 |

What they describe, in summary:
- the price going up again and again;
- a starting price that rose once they were committed;
- having to phone to change plans;
- being charged on the day they cancelled;
- a cancellation that support said couldn't be done;
- prompts to upgrade inside a product they already pay for.

The exact words, with links, are in `fixes.md` and `reviews.csv`.

## The model

**Free beta first (decided 2026-12-05).** Nothing is charged during the beta. Before it ends, every user gets an email at least 30 days ahead with the price and the date, and chooses then. If they don't choose to pay, nothing is charged and their books stay readable for 90 days. The terms (`/terms`) say this. The plans below are what follows the beta.

**A 30-day free trial, with no card needed. Then two flat plans, monthly or yearly.** Yearly is 10 months' price for 12.

| plan | for | monthly | yearly | includes |
| --- | --- | --- | --- | --- |
| **Solo** | one owner doing their own books | **$15** | **$150** | 1 user, plus your accountant free |
| **Team** | a small business with a few people in the books | **$35** | **$350** | up to 5 users, plus your accountant free; every role (admin, standard, reports-only, accountant) |

Both plans include every feature Levelstone has: invoices, bills, banking, reconciliation, reports, attachments and the audit log. There are no features held back to sell an upgrade. That's the "nothing sold to you inside the app" promise, applied to plans.

Why these numbers:
- **Solo at $15** sits under every paid plan above. It's honest about what Levelstone lacks today (no payroll, sales tax returns, bank feeds or phone app).
- **Team at $35** is flat: one price for up to five people. FreshBooks charges $11 per extra person, and the original's per-plan user caps force an upgrade at the 2nd, 4th and 6th person.
- **No introductory discount.** The price you see is the price you pay. A low first three months is what makes month four feel like a hike.

**One commitment for you to decide** (it's a business promise, not a technical one): **a price lock.** Your price doesn't rise for as long as your subscription stays active on that plan. New prices would apply only to new sign-ups. It's the strongest answer to the top billing complaint, but it limits what you can do later. A softer version is "no rise for 12 months, and 60 days' notice by email before any rise". `landing.md` uses the softer version until you choose.

## Billing fixes, built into the product

None of this exists yet. Subscription billing isn't built, and it's the first launch blocker in `launch-plan.md`.

| complaint | fix |
| --- | --- |
| "needed to call to upgrade" | Upgrade, downgrade and cancel yourself, under Settings → Plan, through Stripe's Customer Portal. No phone, no chat, no "retention offer" screens. |
| charged the day they cancelled | Cancelling stops the next charge. Access runs to the end of the period already paid, and the confirmation email says the date. |
| "unable to cancel" | One "Cancel plan" button, one confirmation. The audit log records it. |
| surprise renewals | Email 7 days before a yearly renewal, with the amount, the date and a link to cancel. Monthly plans get a receipt each month. |
| the price rising after sign-up | No intro pricing, and the price lock or notice period above. |
| per-seat jumps | Team is flat for up to 5. A 6th user is refused with a plain message ("Team covers 5 people"), never added and billed. |
| leaving with your data | After cancelling, the books stay readable and exportable for 90 days, then are deleted, with an email first. Export everything (fix 3 in `fixes.md`) must exist before launch. |
| upsell popups | None. Plan details live on one page in Settings. A test fails on any promotional banner or modal (fix 2). |

## Stripe products and prices (you create them)

In your own Stripe account, **test mode first**:

| product | price id (suggested lookup key) | amount | interval |
| --- | --- | --- | --- |
| Levelstone Solo | `solo_monthly` | 15.00 USD | month |
| Levelstone Solo | `solo_yearly` | 150.00 USD | year |
| Levelstone Team | `team_monthly` | 35.00 USD | month |
| Levelstone Team | `team_yearly` | 350.00 USD | year |

Settings to use:
- **Customer Portal** (Settings → Billing → Customer portal): turn on cancel at period end, plan switching between these four prices, updating the payment method and invoice history. Leave cancellation reasons optional. Turn off retention coupons.
- **Trials** are set per subscription (30 days, no payment method required). The app starts them, not a Stripe coupon.
- **Tax:** decide on Stripe Tax with your accountant. Prices above exclude tax.
- **Keys** go in `.env.local` (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`). `.env.example` already lists the names.
