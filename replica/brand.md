# Brand: Levelstone

Set 2026-12-05 by /replica-brand, from angle A in `fixes.md` ("the steady one"): bookkeeping that stays where you left it. No ads, no surprise automation, nothing sent unless you said so, everything exportable.

## The name

**Levelstone.** Level, as in true and even, and a stone, which stays where you put it. Together: books that don't shift under you. It's one word that's spelled the way it sounds. It shares nothing with the original's name in sound, look or meaning, and it's no pun on it.

It's set in one place, `app/src/lib/brand.ts` (and `APP_NAME` in `.env.example`), so switching to the runner-up is a one-line change.

### 20 candidates, cut to 5

| style | candidates | cut because |
| --- | --- | --- |
| descriptive | Steadybooks, Plainbooks, Keelbook | the "-books" ending is too close to the original's pattern |
| compound | **Levelstone**, **Holdsteady**, **Evenset**, **Stillkeel** | kept for checks |
| invented | **Keelby**, Orvel, Ledra, Tallio | Orvel and Ledra are hard to spell after hearing once; Tallio sounds like Tally (Tally Solutions, accounting) |
| metaphor | Cairn, Ballast, Plumb, Lodestone, Hearth | Cairn, Ballast and Plumb: every .com and .app variant tried was registered (2026-12-05); Lodestone and Hearth say nothing about steadiness |
| verb | Tally, Settle, Keep, Square, Balance | Tally and Square are taken in accounting and payments; the rest are too generic to protect |
| (working name) | Ledger | a generic accounting word, a hardware-wallet company's brand (class 9) and an existing plain-text accounting tool |

### Checks on the 5

Run means run on the date shown, through an official public lookup. **To run** means not done: no public API, or it needs your login. "Not registered" means the registry's RDAP had no record that day. That isn't a purchase or a hold, so register it before anyone else does.

| check | Levelstone | Keelby | Stillkeel | Evenset | Holdsteady |
| --- | --- | --- | --- | --- | --- |
| .com | registered (2026-12-05) | registered | registered | registered | registered |
| get<name>.com | **not registered** (2026-12-05) | not registered | not registered | not registered | not registered |
| <name>.app | **not registered** (2026-12-05) | not registered | not registered | registered | registered |
| <name>.co | to run (registry lookup failed) | to run | to run | to run | to run |
| App Store, exact name | **none** (2026-12-05) | none | taken: "Stillkeel: Plank Stability" | taken: "Evenset: Workout Tracker & Log" | taken: several "Hold Steady" apps |
| Google Play | to run | to run | to run | to run | to run |
| GitHub user or org | **free** (2026-12-05) | taken | free | taken | taken |
| X, Instagram, TikTok | to run | to run | to run | to run | to run |
| the web, name + accounting | nothing found (2026-12-05). Nearest: "Level Software", a bookkeeping company, so watch the "Level" overlap | nothing found | nothing found | nothing found | nothing found |
| US trademark (USPTO, classes 9, 36, 42) | to run | to run | to run | to run | to run |
| EU trademark (EUIPO eSearch or TMview) | to run | to run | to run | to run | to run |
| Canada (ISED trademarks database) | to run | to run | to run | to run | to run |
| global (WIPO Global Brand Database) | to run | to run | to run | to run | to run |

**Pick: Levelstone.** It's clear on every check that was run, and its `.app` domain is free. **Runner-up: Keelby**, which has the same clean App Store and domain results but a taken GitHub name.

These are screening checks, not legal clearance. Before you spend money on the name, have a trademark lawyer search it, in particular for "Level"-prefixed names in financial software (class 36) and SaaS (class 42).

## Palette

Only the brand roles changed. Every other role (text, borders, danger, success, warning) stays as replica-design set it.

| role | before (placeholder) | Levelstone |
| --- | --- | --- |
| accent, focus, info | #3550cc indigo | **#5b3a8f deep plum** |
| accent-hover | #2a41ab | #482d73 |
| accent-subtle, info-subtle | #eef1fc | #f4f0fa |
| nav-active | #e4e8fa | #ece5f6 |
| seg-unbilled (chart) | #7a4fd1 violet | #3d6f8e slate blue (kept apart from the accent) |

Why plum:
- The original's signature is a green, and its parent company's is a blue. The placeholder indigo sat close to that blue; plum is a different family from both.
- It's clear of danger red, so a primary button never reads as a warning.
- It's calm and dark, which suits "steady".

`contrast.py design/tokens.json`: **33 pairs, 0 failing AA** (white on accent 8.6:1, accent on surface 8.0:1). The original's colours are in `brand.json`, so the sweep fails if either comes back.

The email button colour is inline because email can't use CSS variables, so it's set by hand in `app/src/lib/email/templates.ts`. Keep it equal to `accent`.

## Logo brief

- **The idea:** three flat stones stacked level, a cairn that's balanced and stays put. It's the name's two words in one picture, and the promise that things stay where you left them.
- **Mark type:** a symbol plus wordmark. The symbol alone is the favicon and app icon.
- **Wordmark:** "Levelstone" in one weight, sentence case, from an open humanist sans (the app uses Inter; a designer may choose a display cut, but it must be open-licensed). No ligature tricks.
- **Must work at 16px:** at that size the three stones must still read as three. Keep it to two or three shapes, without fine lines.
- **Colour:** plum (`#5b3a8f`) with white, and a one-colour version in text ink. No gradients.
- **Deliverables:**
  - SVG (symbol, wordmark, lockup);
  - a 1024×1024 app icon with no transparency for iOS;
  - a favicon set (`icon.svg`, a 32px `.ico`, a 180px Apple touch icon);
  - a 1200×630 social image.
- **Must not resemble the original's mark.** No circle-in-a-circle, no rounded green roundel, no initials inside a circle, no green-and-white pair, no "q" or "b" letterform tricks. Put the original's logo next to every draft and check.
- **Placeholder in the app now:** `app/src/app/icon.svg`, three white stones on a plum square, drawn here. It replaces the Next.js default favicon that shipped with the starter.

## Voice

**Steady, plain, straight.**
- **Steady, not dull.** Calm about money, with no exclamation marks and no hype. Warmth comes from being reliable, not from cheerfulness.
- **Plain, not curt.** Everyday words: "money in", "owed", "paid". Use an accounting term only when it's the one people search for (A/R aging), and say what it means once.
- **Straight, not blunt.** Say what happened and what didn't. When it's our fault, say so.

| do | don't |
| --- | --- |
| "That didn’t save, and nothing in your books changed." | "Oops! Something went wrong 😬" |
| Say what *didn't* happen: "Nothing was sent to anyone." | Leave people guessing whether a customer got an email |
| "Lines wait for your review, unless a rule you made adds them." | "Our AI handles it for you!" |
| One action per button, named for its result: "Void it", "Save draft" | "Submit", "OK", "Continue" when something specific happens |
| Ask before anything leaves the books: emails, reminders, payments | Turn on a behaviour in an update and announce it afterwards |

### The ten most-seen strings, rewritten

| where | before | after |
| --- | --- | --- |
| Sign-up intro | Free while you try it. We'll email you a link to confirm your address. | Free while you try it. We’ll send one email to confirm it’s you. After that, you only get the emails you ask for, plus a note if your password changes. |
| Sign-in intro | (none) | Everything is where you left it. |
| Sign-in or sign-up error | Something went wrong on our side. Try again in a minute. | That one’s on us, not you. Try again in a minute. |
| Any save that fails (3 places) | Something went wrong saving this. Nothing was recorded. Try again. | That didn’t save, and nothing in your books changed. It’s safe to try again. |
| Saved banner on every sales document | It’s in your books now. Reports already include it. | It’s in your books, and reports include it. Nothing was sent to anyone. |
| Banking, all filed | You're all caught up / Every line from the bank is in your books. Upload the next statement when it's ready. | All caught up / Every bank line is in your books. Upload the next statement whenever you’re ready; nothing is added until you say so. |
| Banking, first visit | Add the accounts your business banks with, then upload their statements here. | Add the accounts your business banks with, then upload a statement. Lines wait for your review, unless a rule you made adds them. |
| Sales, empty | Your invoices and the payments you receive show up here. | Invoices you create and payments you record land here, newest first. Nothing goes to a customer until you send it. |
| Void confirmation | … The record stays, marked void, so the number isn't reused. | … The record stays, marked void, so nothing quietly disappears and the number isn't reused. |
| Refused void or delete | Not changed | Nothing changed |

Each "after" claim was checked against how the app behaves:
- every account email is one you triggered, apart from the password-changed note;
- saving never emails anyone;
- the sales list is newest first;
- bank lines are added only by you or by your own rules.

## The sweep

`python sweep.py app --config brand.json` (2026-12-05): **clean.** I confirmed the sweep catches hits by running it on a copy of `recon.md`, where it flagged the original's name.

Removed or changed in this pass:
- the working name "Ledger" in the page title, sign-in header, emails, PDF producer and `.env.example`, now `APP_NAME` from `src/lib/brand.ts`;
- the Next.js default `favicon.ico`, replaced by `icon.svg`;
- the first migration's header comment, which named the original;
- "QBO" on the bank-upload screen, now ".qbo", the bank file extension Levelstone reads;
- the package name, now `levelstone`.

**Checked by eye:** the favicon, the page titles, the sign-in and sign-up pages, and the email button colour. A placeholder social image (`app/src/app/opengraph-image.tsx`, added 2026-12-05) uses the same three stones; replace it with the designer's version. No app icon yet.

**Left as is, on purpose:**
- **The word "ledger" as accounting vocabulary:** the `ledger_entries` table, "General ledger", the `lib/ledger` folder.
- **The session cookie `ledger_session`.** Renaming it would sign everyone out, so rename it before launch, while there are no users.
