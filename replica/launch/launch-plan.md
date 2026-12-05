# Launch plan

Written 2026-12-05 by /replica-launch. Angle A from `fixes.md`: bookkeeping that stays where you left it.

## Before anyone pays: the blockers

**Update 2026-12-05 (later):** Levelstone is completely free, so blocker 1 is gone: there is no billing to build. Card payments on invoices (Stripe Connect, each business its own account, no platform fee) and bank connections (Plaid) are built and tested with fakes; they switch on when you add your Stripe and Plaid keys. Plan names below (Solo, Team) are only research now.

**Status 2026-12-05:** going live as a free beta first. Blockers 4 (privacy and terms: drafted, waiting on a lawyer and your three LEGAL env values) and the social image (a placeholder) are in progress; blocker 1 (billing) now only has to land before the beta ends, not before it starts.

Levelstone isn't ready to charge money yet. `parity.md` says "not shippable": the feature score is 70.5 against the 80 bar, though every must-have is done. These come first, in order:

| # | blocker | why it blocks | skill |
| --- | --- | --- | --- |
| 1 | ~~**Subscription billing**~~ dropped 2026-12-05: Levelstone is free | — | — |
| 2 | **Export everything** (fix 3) | the landing page promises it as "Coming", and cancelling promises 90 days to take your books with you | /replica-build |
| 3 | **Invite people** (owner invites a teammate or accountant) | "your team and your accountant, each with their own login" depends on it | /replica-build |
| 4 | **Privacy policy and terms**, with every processor listed (host, database, Stripe, email, analytics, error tracking) | legally required, and both stores require a policy URL | write, then a lawyer reads |
| 5 | **The guard test for no upsells** (fix 2) | the page promises it | /replica-test |
| 6 | **Rename the `ledger_session` cookie** | free now, costs everyone a sign-out later | one line, plus tests |
| 7 | **The name checks marked "to run"** in `brand.md` (USPTO, EUIPO, Canada, WIPO, handles), then register `levelstone.app` | don't print a name you might have to give up | you, then a lawyer |
| 8 | **The real logo**, app icon and social image (brief in `brand.md`) | the placeholder icon is fine for a beta, not for stores | a designer |
| 9 | ~~Your choice on the price lock~~ not needed: free | — | — |

## A beta list, before launch

The sign-up page already works. Use it as the beta and keep it small. Don't build a separate waitlist:

- Add a "beta" label in the app header and a short note on the landing page ("In beta: free until billing is switched on. We'll email you before you're charged anything, and you choose then"). This is honest and matches the voice.
- Cap it at about 30 businesses until blockers 1 to 3 are done. Built: `BETA_MAX_COMPANIES` (default 30) is enforced by the database. While the beta is full, sign-up and setup say so, and the support address lets people ask to be told when there's room.
- Each beta user gets a personal email from you, not an automated sequence. Nothing is sent that they didn't ask for, including from you.

## Analytics and error tracking, live before the first user

Pick tools that fit the promise: no ad trackers, no cross-site cookies.

- **Product analytics:** a cookieless, privacy-first tool (Plausible, or self-hosted Umami), page views only. For the core flow, count events on your own server instead: signed up, finished setup, first invoice, first bank upload, first reconcile. These five numbers are the funnel.
- **Error tracking:** Sentry or similar, with request bodies and form values scrubbed. Financial data must never land in a third-party log. The app already avoids user data in URLs and logs (backend checklist).
- **Uptime:** a free external check on `/` and `/sign-in` every 5 minutes, alerting your phone.
- You create these accounts and put the keys in `.env.local`. Add each one to the privacy policy.

## Where the original's unhappy users talk

From the research (`reviews.csv`: 500 App Store reviews and 37 Hacker News comments). These Hacker News threads hold several of the comments, so they're where the conversation already happens:

| thread | date | comments in the research |
| --- | --- | --- |
| "An open-source alternative to QuickBooks" (https://news.ycombinator.com/item?id=36118990) | 2023-05-29 | 5 |
| "The end of the accounting search" (https://news.ycombinator.com/item?id=36021197) | 2023-05-21 | 4 |
| "The Double Entry Counting Method" (https://news.ycombinator.com/item?id=32948495) | 2022-09-23 | 3 |
| "GnuCash 5.9" (https://news.ycombinator.com/item?id=41699730) | 2024-09-30 | 2 |
| "Plain Text Accounting" (https://news.ycombinator.com/item?id=41550603) | 2024-09-15 | 2 |
| "Ask HN: How does TurboTax get away with dark patterns?" (https://news.ycombinator.com/item?id=30409523) | 2022-02-20 | 2 |

These are old threads. Don't reply to them to advertise: it's poor form on HN and gets flagged. They show what to say in your own post.

**Not researched yet:** Reddit. Its API needs an app registered under your account, so it wasn't read. The likely places are small-business, bookkeeping and accounting subreddits; read each one's self-promotion rules before posting. **The App Store reviewers** can't be contacted and shouldn't be. Their words are research only.

## The launch post

**Show HN**, once blockers 1 to 3 are done and the beta has used it for a few weeks. Show HN needs something people can try without a call or a waitlist, so link the sign-up and a read-only demo.

- **Title:** Show HN: Levelstone – bookkeeping that doesn't change your books behind your back
- **First paragraph:** Lead with the fix, not the clone. "Every save tells you what changed and what didn't; nothing is emailed, filed or categorised unless you did it or wrote the rule. Flat price, no intro discount, cancel with one button." Then what it does, then what it doesn't do yet (payroll, bank feeds, phone app). The plain list of what's missing earns more trust on HN than any feature does.
- **Don't** name the original in the title. In comments, if asked, answer factually about what Levelstone does. A comparison page is a legal question for a lawyer in your country.
- **Product Hunt:** optional, later, with the real logo and screenshots. The audience is less likely to be small-business owners.

## The first 10 users, by hand

Find these yourself, not with ads:

- **3 to 4 bookkeepers or accountants** who keep books for small clients. They pick the software for several businesses each, and "bookkeepers" was a theme in the research. Ask them to put one real client's month through Levelstone alongside their current tool.
- **3 to 4 sole owners** who do their own books: freelancers, trades, a small shop. These are the Solo plan.
- **2 to 3 businesses with 2 to 5 people** in the books. These are the Team plan; this tests roles and, once built, invites.

For each one: a 30-minute call while they do their real month-end, with you watching and not helping. Write down:
- where they stopped;
- what they looked for and couldn't find;
- what they'd pay;
- what would make them leave.

Put what you learn into `features.csv` and the next `/replica-build`.

## The store listings

`listing.json` passes `listing.py` (0 errors, 0 warnings, 2026-12-05). **There is no native app yet.** Levelstone is a web app that works in a phone's browser. Don't submit a wrapper around the website: Apple rejects apps that are just a website (guideline 4.2, minimum functionality). The listing is ready for when the Expo app exists. For that submission, prepare:

- **Screenshots** at the sizes App Store Connect and Play Console ask for at upload time. They change, so check then. Show the fixes: the "Nothing was sent to anyone" banner, attachments on a bill, the audit log.
- **Apple privacy labels / Play data safety:**
  - collected: email address, financial info (the books), user content (attachments), all linked to the user;
  - none used for tracking or ads;
  - data deletable in the app (account deletion is built).
- **Privacy policy and support URLs** on the live domain (blocker 4).
- **Age rating:** expected 4+ / Everyone, since there's no user-to-user content. Confirm in the questionnaire.
- **Review notes and a demo account** for the reviewer: a dedicated account with sample books, created for review. Never your own login.
