# Parity

Ledger (working name) against QuickBooks Online, measured 2026-12-03 by /replica-diff at commit 9f8835b (after M3 and its test pass). Previous runs: 19.9 on 2026-12-02 (M1), 29.4 after M2.

## Verdict: not shippable

**Overall 37.7 / 100.** That's the feature score alone; there's still no layout score (see below).

- Must-haves: **21 of 46 done**, 9 more partial, 16 not started. Any must-have missing means not shippable.
- Bugs: **no open S1 or S2**. `bugs.md`: 12 found, 12 fixed (1 S2, 7 S3, 4 S4).
- Tests: 138 browser tests (Edge, 1440 and 390 wide, axe on every screen, fail on any console error or 5xx), 80 unit tests.
- In plain terms: the sales side is close to complete. You can invoice, email the invoice with a PDF and a customer link, take payments, issue sales receipts and credit memos, and make bank deposits. The accounting core (chart of accounts, registers, journal entries, transfers, void and delete, closing the books, audit log) is mostly done. Nobody could run their books on it yet: there are no bills or expenses, and no bank transactions or reconciliation.

## Feature score

Weights: must 3, should 2, could 1; partial counts half; the 12 `skip` rows (payroll, banking licence, Intuit's data and partners) are left out. Before scoring I refreshed one stale note (the + New menu now opens every sales and accounting form). The score didn't move.

| area | score | features | since M1 |
| --- | ---: | ---: | --- |
| onboarding | 100.0 | 2 | +25 |
| accounting | 81.1 | 13 | +48.7 |
| sales | 61.2 | 23 | +31.0 |
| dashboard | 33.3 | 2 | — |
| reports | 27.3 | 9 | — |
| navigation | 25.0 | 2 | — |
| settings | 20.0 | 6 | +10 |
| expenses | 0.0 | 8 | — |
| banking | 0.0 | 14 | — |
| taxes | 0.0 | 4 | — |
| mobile | 0.0 | 5 | — |
| inventory, time, projects | 0.0 | 5 | (could-haves) |

### Must-haves not done (25), in build order

**Not started (16)**
- expenses: vendors list and detail (S28 S29), expense / check / card charge (S32), bill with category and item lines (S30 F08), pay bills in a batch (S31), vendor credit (S33), attach files to transactions (S52)
- banking: import CSV/QFX/OFX (S07), dedupe re-imported lines, the For review / Categorized / Excluded screen (S05 F02), categorize with splits, match a bank line to an existing payment / bill / deposit, bank rules with priority and auto-confirm (S08 F03), reconcile to a statement (S10 S11 F10), the reconciliation report and history (S12)
- reports: A/R and A/P aging; general ledger and transaction detail by account

**Partial (9)**
- accounting: register has no inline edit row; opening balances for customers and vendors wait for open-document import; one starter chart, not one per industry; payments, receipts and credit memos can't be edited after saving (void and redo)
- reports: P&L is accrual only (cash basis in M6); no drill-down or export
- sales: no tax exemption on customers (sales tax is M7); PDF uses standard fonts, so emoji and non-Latin text print as "?", and there's no logo; no draft invoice status

Should-haves and could-haves still missing: 34, listed in `features.csv` and in `python parity.py features.csv`.

## Layout score: not measured

`replica/screens/` is still empty. The recon used public text sources only, with no account and no screenshots, so there's nothing of the original to compare against. Feature parity is the number that matters; layout is the lesser score, and colour is ignored either way.

To get a layout score, take screenshots by hand of the original's public pages (app store listing screenshots, help-article images) or of your own account. Use 1440×900 and 390×844, name them by screen ID (`S21.png`, `S21-390.png`), and run /replica-diff again. Don't script or scrape them.

**Clone regression.** The clone's side is ready in `clone-screens/`: 33 screens and states at two widths. I re-shot all of them after the test fixes and ran a pixel diff against the earlier set:
- Every screen scored 100 except the audit log (S46: 97.7 at 1440, 89.9 at 390). That change is data, not layout: rows saved in the same second come back in a different order on each fresh seed.
- The re-shoot showed one wording problem: a row read "Changed public token hash". It now reads "Changed customer link" (sent date, opened date, invoice email and number get plain names too).
- Diff image: `diffs/regress-S46-390.png`.

## Behaviour differences, by built flow

Click counts for the original are approximate, from the recon map's walkthroughs.

| flow | original does | clone does | fix or keep |
| --- | --- | --- | --- |
| F01 setup | ~14 clicks, including connecting a bank | ~6 (sign up, confirm email, name and time zone); no bank | build: bank import (M5) |
| F04 invoice | ~8 clicks to create **and send** | ~8 to create and send (Save, Send, Send); the customer field fills in their terms and email | keep |
| F04 send | one email to all recipients | one copy per recipient, so customers don't see each other's addresses. A provider error retries only the address that failed, and a failed resend leaves the old link working (BUG-010, BUG-011) | keep |
| F04 viewed | marks Viewed when the customer opens it | the same, but the owner previewing their own link doesn't count | keep |
| F04 edit | can edit a paid invoice; payments may unapply | can't lower the total below what's been paid; customer locked once paid | keep (stricter, no silent unapply) |
| F04 numbering | auto-numbers; a duplicate is a warning you can override | auto-numbers; a duplicate is refused | keep |
| F05 online pay | customer pays from the emailed invoice in about 3 clicks | customer view, PDF and Viewed work; no Pay button | build (M7, Stripe) |
| F06 payment and deposit | ~9 clicks including the bank deposit | ~4 to record a payment, ~3 to deposit (tick, Save). Voiding a deposit puts its payments back to deposit | keep |
| F06 two tabs | (not observable) | the second save of the same invoice or deposit is refused with a message | keep |
| F18 credit memo | credit applies on the next payment, or by hand | applies to the oldest open invoice at once, with the rest kept as credit; "Apply credit" on the customer later | keep; refund receipt in M4 |
| F11 reports | ~6 clicks; drill-down, cash/accrual, export | 2 clicks to the P&L; ranges only | build (M6) |
| F13 close the books | closing date and password | the same; the password is asked inline on any form that touches a closed date | keep |
| sessions | stays signed in; 2-step verification | 30-day session, sign out everywhere; no 2FA | build 2FA before bank connections |
| errors | (not observable) | field messages on every form; junk URLs render the page; a stale record link shows a not-found panel (tested) | keep |

Where the clone takes fewer clicks than the original, it's now doing the same job: send and deposit work. So those count as wins, not shortcuts.

## Top five to build next

M4 and M5 cover 14 of the 16 must-haves not started. They're also the architecture's next milestones.

1. **Vendors, and expenses / checks / card charges** (S28, S29, S32). The everyday money-out entry. Without it, the P&L only shows income.
2. **Bills and pay bills in a batch, plus vendor credits** (S30, S31, S33, F08). Accounts payable, and the A/P side of the balance sheet.
3. **Attachments** (S52). Receipts on expenses and bills, stored in your own bucket with size and type limits. Needed before mobile receipt capture.
4. **Bank file import with dedupe, and the For review screen with categorize and splits** (S05, S07, F02). The heart of bookkeeping for most users, built from CSV/QFX/OFX first so no aggregator contract is needed.
5. **Match to existing transactions, and bank rules** (S08, F03). Turns the payments and deposits already recorded into one-click matches.

After that comes M6: reconcile, the general ledger, aging reports, cash basis, drill-down and export. That completes all 46 must-haves (phase 1).

## Next

Run `/replica-build` for M4, purchases. Run /replica-entrepreneur once the must-haves are in.
