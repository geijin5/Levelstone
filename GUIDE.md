# Levelstone: the complete setup guide

This guide takes you from nothing to books you can trust: the server, your business, your bank and
card accounts, Square and Stripe, and the monthly routine. Follow the parts in order the first time.

- **Part 1–2** happen once, on the server.
- **Part 3–6** set up your business in the app.
- **Part 7** covers situations that trip people up (several Square locations, Square Loans, your own
  money moving in and out, invoices paid somewhere else).
- **Part 8–9** are the routine and the upkeep.

Paths in this guide assume you installed with the one-command installer or `git clone` into
`/opt/levelstone`, so the deploy folder is **`/opt/levelstone/app/deploy`**. Every `docker compose`
command below runs from that folder.

---

## Part 1. Install the server

You need:
- A **Proxmox** server (or any Linux machine with Docker).
- A **domain on Cloudflare** (the free plan is fine), for `https://books.yourdomain.com`.
- An **email account that can send over SMTP** (Google Workspace or Microsoft 365 with an app
  password, Brevo, Mailgun, Amazon SES, your own mail host). Sign-ups are confirmed by email and
  invoices go out by email, so this isn't optional.

### 1.1 Create the Cloudflare tunnel first

The installer asks for its token.

1. Cloudflare dashboard → **Zero Trust → Networks → Tunnels → Create a tunnel** → **Cloudflared**.
   Name it `levelstone`.
2. On the install screen choose **Docker** and copy the long token after `--token`. Don't run the
   command shown; Levelstone's `tunnel` container does that.
3. **Next → Public hostname:** subdomain `books`, your domain, service **HTTP**, URL **`app:3000`**.
   Under **Additional application settings → HTTP Settings**, set **HTTP Host Header** to
   `books.yourdomain.com`.
4. For your domain, set **Always Use HTTPS: On**, **Email Address Obfuscation: Off**,
   **Rocket Loader: Off**, and **Bot Fight Mode: Off** if you'll use Stripe or email-in (it
   blocks their webhooks).

### 1.2 Run the installer

In the Proxmox web UI, open **your node → Shell** and run:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/geijin5/Levelstone/master/app/deploy/proxmox-install.sh)"
```

Answer its questions: container ID, storage, your web address (`https://books.yourdomain.com`),
the tunnel token, and your email settings. It creates a Debian container with Docker, downloads
Levelstone, writes the settings with fresh random passwords and keys, and starts it. Nothing is
installed on the Proxmox host itself.

Not on Proxmox, or prefer doing it by hand? Follow
[app/deploy/SELF-HOSTING.md](app/deploy/SELF-HOSTING.md) or the Quick start in the
[README](README.md#quick-start-any-linux-server).

### 1.3 Save the encryption key

Get into the container from the Proxmox shell with `pct enter <container-id>`, then:

```bash
grep DATA_ENCRYPTION_KEY /opt/levelstone/app/deploy/.env
```

Put that value in a password manager. It encrypts saved tax IDs and two-step sign-in; without it they
can't be read, even from a backup. **Never put `.env` in Git, a chat, or a screenshot.** It holds every password
and key of your installation.

---

## Part 2. First sign-in and the server checklist

1. Open `https://books.yourdomain.com` and click **Sign up**. **The first account becomes the
   server's owner.** Use your own email.
2. Confirm the email. If email isn't working yet, the message is in the log instead:
   ```bash
   docker compose logs app | grep -A20 'EMAIL to'
   ```
3. Your Home page shows **Finish setting up your server**. Open **Settings → Server setup** and
   work down the list. Each step has a live check and the exact commands to copy:
   web address, Cloudflare and HTTPS, email (**Send a test email**), encryption key, the daily job,
   backups, copying backups off the server (a NAS), and who can sign up.
4. Leave **`SIGNUPS=invite-only`** (the default). Nobody else can make an account unless you invite
   them from **Settings → Users**.

---

## Part 3. Set up your business

The first time you sign in, Levelstone asks for your business's name, time zone and industry, and
creates a starter **chart of accounts** for that industry.

Then go through **Settings**:
- **Company details:** legal name, address, email and phone. They appear on invoices.
- **Fiscal year start** and **accounting method**.
- **Taxes:** your income tax form, for the year-end tax worksheet.
- **Sales tax:** only if you charge it. See [7.7](#77-sales-tax).
- **Invoice style:** logo, colours and the message on invoices.
- **Lists:** payment methods and terms.
- **Import from a spreadsheet:** bring customers, vendors and products from your old software as
  CSV files.

### Invite the people who help you

**Settings → Users → Invite.** Give each person the smallest role that does the job (for example,
view-only for your accountant until they need more).

**Shop staff** is the role for people who work the counter. They get their own Home (scan stock,
today's checklists, catering this week, what's running low) and a short menu: Stock, Checklists,
Catering and Feedback. They can scan and count stock, fill in checklists, book catering orders and
read feedback. They can't see the bank, sales, expenses, reports or settings, and they can't add
stock items, change the checklists, or make invoices. The database itself refuses them the rest,
not just the menu. Each person needs their own email to sign in; they can turn on two-step sign-in
and phone alerts from their own account.

### Choose when Levelstone signs you out

After **30 minutes** with no clicks, typing or scrolling you're signed out, with a warning a minute
before. Change the time, or turn it off, under your account menu → **Account and password → Sign out
when inactive**. Each person sets their own.

### Turn on two-step sign-in

Your books are on the internet, so a stolen password shouldn't be enough to open them. Under your
account menu → **Account and password → Two-step sign-in**:

1. Enter your password and choose **Set it up**.
2. Scan the code with an authenticator app on your phone (Google Authenticator, Microsoft
   Authenticator, 1Password, or Passwords on an iPhone), then type the six digits it shows.
3. **Save the ten backup codes** somewhere that isn't your phone. Each one signs you in once if you
   lose it. They're shown only then; you can make new ones later.

From then on, signing in takes your password and a code. Tick **Don't ask again on this device for
30 days** on a computer only you use. Each person turns it on for themselves.

Lost the phone and the backup codes? Whoever runs the server can turn it off for that person. Run this
in `/opt/levelstone/app/deploy`, with their sign-in email:

```bash
docker compose exec db psql -U levelstone -d levelstone -c "update app_auth.users set totp_enabled_at = null, totp_secret_enc = null where email = 'you@example.com'"
```

### Put Levelstone on your phone

Open your Levelstone address on the phone and add it to the home screen: in **Safari** tap Share →
**Add to Home Screen**; in **Chrome** tap ⋮ → **Add to Home screen**. On Android, press and hold the
icon for **Snap a receipt**. On an iPhone, the button is at the top of Home.

### Get a weekly summary

**Settings → Automatic emails → Weekly summary.** Tick it, and each Monday you get last week's
income and profit, each location's income, what's in the bank, and what needs attention.

### Have receipts read for you (optional)

Snap a receipt can fill in the total, date and vendor from the photo, and the category you last used
for that vendor. Photos are sent to Anthropic's Claude to be read, and you pay Anthropic by use.

1. Make an API key at [platform.claude.com](https://platform.claude.com) and set a spending limit there.
2. On the server, in the deploy folder, put it in `.env` as `ANTHROPIC_API_KEY=` and run
   `docker compose up -d`.

Leave it blank and photos are never sent. Always check the total before you save.

---

## Part 4. Make one account for every real bank, card and payment account

Your books need **one account for each place money actually sits**, named so you'll recognise it.
This is the most important step: almost every bookkeeping mess starts with two real accounts
sharing one account in the books.

Go to **Chart of accounts → New account**:

| Real thing | Account type | Example name |
|---|---|---|
| A business checking or savings account | **Bank** | `Main Checking` |
| Each **Square bank account / location** (Square Checking, one per location) | **Bank** | `Downtown`, `Food Truck` |
| **Square itself** (the balance Square holds before paying out) | **Bank** | `Square` |
| A business credit card | **Credit card** | `Business Visa` |
| PayPal, Venmo Business, Cash App Business | **Bank** | `PayPal` |
| Cash in the till | **Bank** | `Cash drawer` |

For each one, fill in **Opening balance**: the balance on the day before the first transaction
you'll bring in, taken from that day's statement. It's balanced against *Opening balance equity*
automatically. If a statement file has a **Balance** column, the oldest row's balance minus its
amount is that number.

**The starter accounts you don't use** (Checking, Savings, Business credit card): open the ⋯ menu in
**Chart of accounts** and choose **Make inactive**. Accounts are never deleted, so history stays
intact, but inactive ones disappear from Banking, pickers and reports. An account must be at $0.00
to be made inactive.

**Personal accounts don't get an account in the books.** Money moving between your personal accounts
and the business is recorded as *Owner investment* (in) or *Owner draws* (out); see Part 7.3.

---

## Part 5. Get your transactions in

There are two ways. Use whichever each account supports; you can mix them.

### 5.1 Square: connect it directly

Needs `SQUARE_APPLICATION_ID` and `SQUARE_APPLICATION_SECRET` in `.env` (see
[SELF-HOSTING.md, step 7](app/deploy/SELF-HOSTING.md#7-optional-extras)).

1. **Banking → Square connection → Connect Square**, sign in on Square's page.
2. Choose the **`Square`** account from Part 4 as where it goes.
3. Every card sale, Square fee and refund comes in to review, and updates daily (or press
   **Refresh**).

**Don't also upload Square's "transactions" export into the `Square` account.** The feed already
has those sales; a file of the same sales doubles them.

### 5.2 Upload statements (any bank, Square Checking, cards)

1. Download a **CSV, OFX, QFX or QBO** file from your bank's website. For Square Checking, that's the
   **all-activity** export of that location's account.
2. **Banking → Upload transactions**, choose the file and **the matching account**: Downtown's
   statement into `Downtown`, never into `Square` or another location.
3. Check the column mapping in the preview and import.
4. If Levelstone warns that the file looks like another account's, or that the account already fills
   itself from a feed, stop and check. **Use … instead** switches to the account it fits.

Upload the same file again later and only the new lines come in; ones already imported are skipped.
Overlapping date ranges are fine.

---

## Part 6. Review what came in

Everything lands in **Banking → For review**, with a suggestion for each line. You can accept many at
once. Suggestions, strongest first:

| Suggestion | What it means | What to do |
|---|---|---|
| **Possible duplicate of …** | The same money already came in from another file or the feed | Usually **Exclude** |
| **Match: Invoice / Payment / Transfer …** | It's a payment or transfer already in your books | **Match**, so it isn't counted again |
| **Square payout: transfer from Square** | An "N Activities" deposit: Square paying out sales the feed already counted | Accept. Never file it as sales |
| **Transfer from/to …** | Money moving between two of your own accounts | Accept |
| **Rule: …** | One of your bank rules | Accept |
| A category | Levelstone's best guess from past lines | Check it, then accept |

### A receipt for something already in your books

Often the bank line is filed first and the receipt turns up later. When you open an emailed receipt in
**Expenses → Inbox**, or use **Snap a receipt**, Levelstone looks for an expense or bill of the same
amount around that date and shows **Already in your books?** Choose **Attach to this** and the file goes
onto that one. Adding it as a new expense would count the money twice.

### Bank rules

**Banking → Rules** files repeat lines for you: "money in containing STRIPE → Product sales",
"money out containing ADOBE → Software and subscriptions". Tick **Add matching lines to my books automatically, without review** only for rules
you're sure of; otherwise they just suggest.

### Clean up

**Banking → Clean up** fixes the common messes in one place:
- **Duplicates:** the same money brought in twice (a file and the feed, or two exports). Strong
  matches are ticked for you.
- **Move lines:** a statement uploaded into the wrong account. Pick the file and the right account;
  lines filed already are moved with how they were filed.
- **Transfers:** a line out of one account and the same amount into another, filed as an expense and
  income. Recording them as transfers takes both out of profit and loss.

---

## Part 7. Situations to get right

### 7.1 Square with more than one location

Square holds sales, then pays them out to each location's Square Checking account in batches that
show on the statement as **"N Activities"**. So the same sale appears twice: once in the Square feed
(the sale) and once on the location's statement (the payout).

Set it up like this, and it's counted once:
- `Square` (Bank): the Square feed only. Sales and fees go here.
- One Bank account per location (`Downtown`, `Food Truck`): that location's statement uploads only.
- Each **"N Activities"** line is a **transfer from Square** into the location. Levelstone suggests
  it, and rules can't file it as sales.

Afterwards, `Square`'s balance should sit near $0.00, because every sale eventually goes out to a
location.

### 7.2 Square Loans (Square Capital)

The loan arrives as a "Square Loan" deposit. Square then repays it by keeping a share of each day's
card sales, so **repayments never appear on any statement**. They show up as money left behind in
the `Square` account.

- File the loan deposit to a **liability** account (`Square Loan`, type *Other current liability*),
  not income. Borrowed money isn't income.
- What Square keeps is part loan and part fee (usually 10–16% of the loan). The fee is an expense,
  `Square Loan fees`.

**Banking → Square loans** does all of this:

1. **Add the loan:** the amount that arrived, Square's fee (it's in your loan agreement) and the date.
   If the deposit is in Banking, it's offered to you.
2. **File it as borrowed money:** one click, even if it was filed as income.
3. **Record the repayments:** Square says how much it kept from each payout. When there's something
   new, the page shows it; one click makes a journal entry for each month.
4. **Match Square's balance:** if what's owed here isn't what your Square Dashboard says, enter
   Square's number and the difference is recorded.

Repayments already in your books, from the clean-up script or by hand, are found and counted when you
add the loan. Use this page or the script (Part 10, `--square-loans`) for a loan, not both.

### 7.3 Your own money moving in and out

| What happened | Record it as |
|---|---|
| You move personal money into the business (Venmo, a personal card, cash) | **Owner investment** (equity), never income |
| You pay for something for the business with your own card or cash | **New → Paid with my own money**: an expense, with the money counted as *Owner investment*. No bank balance changes. If a bill or expense was put on the business bank by mistake, edit its payment and change **Paid from** to **My own money** |
| You take business money for yourself | **Owner draws** (equity), never an expense |
| A customer paid the business, but the money went to your personal account | Record the payment on the invoice into **Payments to deposit**, then a journal entry: *Owner draws* debit, *Payments to deposit* credit |

A bank rule ("money in containing Venmo → Owner investment") keeps these right going forward.

### 7.4 Card payments: Stripe

**Invoices paid online through Levelstone** (the **Pay now** button). Needs `STRIPE_SECRET_KEY` and
`STRIPE_WEBHOOK_SECRET` (see SELF-HOSTING.md, step 7), then **Settings → Card payments → Get paid by
card**.
- Set **"Stripe pays out to"** to the account the payouts really land in. If you leave it, it uses
  the first active bank account, which may be the wrong one.
- Each payment marks its invoice paid and goes into *Card processor clearing*; Stripe's fee is
  recorded for you. Each payout becomes a transfer into your bank account. When that bank line comes
  in, **Match** it to the transfer.

**Stripe used outside Levelstone** (an online shop, payment links): Levelstone has no other record of
those sales, so file the bank deposit as sales. A rule for "STRIPE" does it.

### 7.5 Invoices from your old software

If you recreate an old invoice in Levelstone and the customer pays it, record the payment on the
Levelstone invoice. Then **Match** the bank line to that payment instead of filing it as a new sale,
or it's counted twice.

### 7.6 Mileage, and a rate that changes mid-year

Log trips in **Expenses → Mileage**. Each business trip is worth its miles at the rate in force **on
the trip's date**.

- **Setting the rate:** in the **Rate** card, enter the cents a mile and leave **Starting** empty to
  use one rate for every trip.
- **When the rate changes during the year** (the IRS has done this mid-year before): enter the
  year's first rate starting **January 1** and the new rate starting **July 1**. The two buttons under
  the form fill in those dates for the current year. Choose **Add rate** for each. Each trip is valued
  at the rate on its date. **Remove** takes a dated rate away again.
- **On the profit and loss:** in **Reports → Profit and loss → Customize → Mileage**, tick **Add a
  mileage line**. Also tick **Show the miles and rate on the line** to get one line per rate, each
  with its miles, rate and dates, such as "Mileage: 1,200 miles at 70¢ a mile, Jan 1 to Jun 30, 2026"
  and "Mileage: 800 miles at 72.5¢ a mile, Jul 1 to Dec 31, 2026". That's the split your tax
  preparer needs.
- **Download the log (CSV)** on the mileage page lists every trip with its rate and value.

---

### 7.7 Sales tax

Off until you turn it on. If you don't charge sales tax, skip this.

1. **Settings, Sales tax**: add the agency you file with (usually your state's revenue department),
   how often you file, the date you started collecting, and its rate. Each agency gets its own
   "… sales tax payable" account: tax you collect is money you owe, not income.
2. A city or county tax filed separately is a second agency. Combine the rates (state plus county)
   under **Combined rates** and choose the combination on a sale; each part still goes to its own
   agency.
3. Turn it on and choose the usual rate. Invoices, sales receipts, estimates and credit memos then
   add the tax. Untick **Tax** on a line that isn't taxable, or untick **Charge sales tax on it** on
   the product. Customers marked as not paying sales tax are charged none.
4. **Sales, Sales tax** shows what you collected in each filing period and what you still owe.
   **Record a payment** when you pay the agency. If the payment is already on a bank statement in
   Levelstone, file that bank line to the agency's sales tax payable account instead.

Levelstone does the maths and keeps the record. It doesn't know your state's rules and doesn't file
the return.

**Square:** sales from the Square feed come in at their full amount, tax included, and sales tax in
Levelstone doesn't split it out. If Square charges tax at your register, file those sales to income
less the tax, or move the tax collected each month to the agency's sales tax payable account with a
journal entry.

## Part 7½. Stock: ice cream, loaded tea, cones, Red Bull and syrups

**Stock** (in the menu) counts what each shop has on hand. It is kept apart from the books: what
stock cost is already counted by the expenses that bought it, so nothing here changes a report.

**1. Add what you keep.** **Stock → New item.**
- Things you make and label yourself (ice cream flavors, loaded tea): choose **I print labels for
  it**. Levelstone makes a barcode for it (LS000001…). Set **Keeps for** to print a use-by date.
- Things that come with a barcode (cone boxes, Red Bull, syrups): choose **It comes with a
  barcode** and scan the package. A case has its own barcode: open the item, **Add a barcode**,
  scan the case and set **One scan counts as** to 24 (or however many are in it).
- Set **Running low at** and Home tells you when it gets there.

**2. Print labels on the Nelko.** **Stock → Print labels**, pick the label size loaded in the
printer and how many of each.
- From a computer with the Nelko driver installed: **Print**, choose the Nelko, and set the paper
  size to the label size with no margins.
- From a phone: **Save as images**, then in the Nelko app add the picture to a label of the same
  size and print as many as you need.

**3. Scan.** **Stock → Scan** (or **Scan stock** on Home on a phone). Pick the shop, then:
- **Add stock** when something comes in or a batch is made; **Take out** when it's opened or used;
  **Count** to set what's really there. Each scan saves at once, with **Undo** if it was a mistake.
- The phone's camera reads the barcode. The first time, allow the camera when the browser asks.
  A Bluetooth or USB barcode scanner works too: it types into the box under the camera.
- A barcode Levelstone doesn't know offers **New item with this barcode** or adds it to an item
  you have.

**4. Let Square sales count down.** **Stock → Square sales.**
1. If it asks, **Sign in again** to Square: it now asks to see which items sell (read only).
   Everything already brought in stays.
2. **Read items from Square**, then **Link** each item to what it uses up and how much per sale:
   a Red Bull sold uses 1 can; if a tub makes about 20 cones, a cone uses 1 cone and 0.05 of a tub.
   Add-ons like "Add Red Bull" or a syrup flavor can be linked the same way.
3. Count your stock first: sales only count from when an item is linked.

Square sales come off when Stock is opened, with **Take off sales now**, and every morning in the
daily job, at the shop each Square location is set to in **Settings → Locations**. Refunds that
name the item put it back. Counting now and then keeps the numbers honest (spills, free samples).

**5. Shopping list.** **Stock → Shopping list** lists what's at or under its running-low level,
grouped by where you buy it, with how many gets it back to **Buy enough to have**. Set both, and
**Where you buy it**, on each item. Pick a shop to see only its stock. **Share list** sends it as a
text; back from the store, tick what you got and **Add ticked to stock**.

**6. Moving stock between shops.** With two or more locations, **Scan** has a **Move** mode: pick
From and To, then scan each case as it goes. On an item's page, **Change the count → Move** does
the same by hand. Both shops' counts change at once, and **Undo** takes back both.

**7. Profit per item.** **Stock → Profit per item** shows each Square item's price, what the stock
it uses costs, and what's left. Type what one of each stock item costs at the bottom of the page (a
$48 case of 24 cans is $2.00 a can). It's before card fees, cups, wages and rent.

**8. Reports.** In **Reports**:
- **Best sellers**: what sells most from Square, by shop, with your busiest days and hours. The first
  read brings in the last 90 days of Square sales.
- **This year against last**: sales income month by month and by shop against last year, from your
  books. For the month under way it compares with the same days last year.

**9. Your website's menu.** **Stock → Website menu** lets your own website show each flavor as
available or **Sold out**, straight from Stock. Only the names you choose and available/sold out are
shared, never counts.
1. **Turn on the website menu**, pick which shop's stock it follows, tick what goes on the website,
   and give each a name and section (Ice cream, Loaded teas).
2. Copy the code and paste it into your website once:
   - **cPanel**: File Manager → public_html → your menu page → Edit. Paste code A where the list
     goes, or add `data-levelstone-item="Vanilla"` to each line of your own menu (code B), and paste
     the `<script>` line just before `</body>`.
   - **WordPress**: a *Custom HTML* block. **GoDaddy Website Builder**: an *HTML* section.
3. The website checks every two minutes. **Pause** stops it; **Make a new link** replaces the code.

An item is sold out when Stock says none are left (scans, counts and Square sales all count).

**10. Alerts.** **Stock → Alerts** tells you when something runs out or gets low at a shop, or a
checklist reading is off (a warm freezer). Each person picks their own: by email, as a notification on
their phone, or both. For phone notifications, open Levelstone on the phone (on iPhone, from its
Home Screen icon; Safari won't do it), tap **Turn on for this phone** and allow notifications. Do
it on each phone. **Send me a test** checks it works. Square sales are read every 15 minutes, so a
flavor that sells out at the register alerts within about 15 minutes.

**11. Opening and closing checklists.** **Checklists** (also on Home on a phone) has today's lists
for each shop. Tap **Add opening and closing lists** to start from ours, then **Edit lists** to change
the jobs. A job is either ticked off, or a reading (a freezer temperature) with the range it should be
in. Each tick records who did it and when. A reading outside its range is flagged in red, alerts
whoever asked for it, and needs a note saying what was done before the list can be finished.
**Past days** is the record by day and shop, ready to print for an inspector.

**12. Sales and weather.** **Reports → Sales and weather**: type each shop's address (looked up by
the US Census Bureau) or its map coordinates. Levelstone then fetches two years of daily weather from
NOAA and the National Weather Service, free, sending only the map point. The report shows each day's
weather next to that day's sales, how hot, cold and rainy days compare with a usual day for that
weekday, and the week ahead. Once there are 30 days of sales, it flags days likely to be busier or
quieter than usual. Weather is for US locations only.

**13. Weekly stock count.** **Stock → Weekly count → Start counting** walks a shop item by item. Type
what's there (or **Scan to find an item**). You don't see what Stock expected until you've typed the
count, so it's a fair count. Each count sets that item straight away. At the end it lists what's
short or extra, and roughly what the missing stock cost (from **Cost per unit**). Extra stock
usually means a delivery that wasn't scanned, or a Square item that isn't linked to what it uses.

**14. Temperatures.** **Checklists → Temperatures** charts every reading from the checklists, one
chart per freezer or fridge at each shop, with the OK range shaded and readings outside it in red.
Point at the chart (or tap it) to see a reading, who took it and any note. If a freezer averages 3°
or more warmer this week than the weeks before, it says so, often before it goes out of range.

**15. Inspection pack.** **Checklists → Past days → Inspection pack for a month**: a month of
checklists at a shop with every job, reading, note, who did it and when, plus the temperature charts.
**Print or save as PDF** to hand to an inspector.

**16. Weather on Home.** Once a shop's weather is set up, Home shows today's and tomorrow's
weather at each shop. When there's enough history, it adds how days like that have sold, such as
"Days around 92°F have run 40% above a usual Saturday."

**17. Season lists.** **Checklists → Add end-of-season and reopening lists** adds two lists that
aren't daily: they carry on over as many days as closing up (or opening) takes, until they're
finished. Any list can be set to **Every day** or **Once a season** in **Edit lists**.

**18. Customer feedback and flavor polls.** **Feedback → Turn on feedback** makes a page for each
shop. Tap **Print the QR cards** and put one on each counter. Customers point their phone's camera
at it: no app, no sign-in. To run a poll, type the question and two to twelve flavors, then **Open
the poll**. It shows on every shop's page until you close it, and customers can suggest their own
flavor. A phone's vote counts once per poll. Ratings and comments land under **Comments**, with an
email or phone only when the customer chose to leave one. **Pause** turns a shop's page off;
**New link** replaces it, and the old QR cards stop working, so print new ones.

**19. Catering and party orders.** First make a product or service to charge with, in **Sales →
Products and services**, such as "Ice cream social, per guest" or "Catering". Then **Catering →
New order**: the customer (or a new one), date, time, place, guests, what you're charging, a
deposit, and the stock it takes. On the order:
- **Make the deposit invoice** opens it as a normal invoice, due in a week. Send it from there
  so the customer can pay from the link.
- **Make the final invoice** after the event bills the order with the deposit taken off.
- The Catering page shows the stock the next two weeks' orders need against what each shop has.
  Nothing comes off stock until you use it, the same as any day.

**20. A catering form on your website.** **Catering → set up the catering form → Turn on the
form.** Copy code A (the form right on your page) or code B (a button that opens it) into your
website once. The page shows the steps for cPanel. When someone sends a request it appears at the
top of **Catering**, and you're alerted if you've ticked **A catering request comes in** in **Stock →
Alerts**. **Book it** opens a new order with their details filled in (and their customer record, if
their email matches one); add what you're charging and save. **Decline** clears it, but doesn't
message them, so reply yourself. **Pause** closes the form; **New link** replaces it, and the old code
stops working.

**21. Recipe cards and the allergen chart.** **Recipes → New card.** Give it a name, a kind (cards
are grouped by it), what goes in and the steps, one a line, and mark each allergen as Contains or May
contain (for shared scoops and toppings). On the card, **Add a photo** takes one from your phone.
**Add cards for ice cream flavors** makes a card for each flavor made here in Stock, so the chart lists
them; open each and mark its allergens. Staff see every card on their phone, and the **Customer can’t
have** buttons hide anything with that allergen. **Allergen chart** prints the whole menu on one page
for the wall. Always check the tubs’ own labels too: the chart is only as right as the cards.

**22. Training for new staff.** **Training → Add the suggested training list**, then change, add or
remove jobs to fit your shops. Each person sees the list on their phone (and on their Home until
they finish) and ticks each job once they can do it alone. You see everyone’s progress; open a person
and tap **Sign off what’s ticked**. A signed-off job can’t be unticked.

**23. Price check.** **Stock → Price check.** Choose the margin you want to keep, and what goes up and
by how much (one stock item, or all of it), and it shows the price each Square item needs, rounded
up. Change prices in Square: Levelstone reads them on its next sync. It needs Square items linked to
stock, and stock costs, from **Profit per item**.

**24. Flavor planner.** **Stock → Flavor planner.** Add flavors to each of the next twelve months, for
one shop or every shop. A flavor named like a Stock item shows what’s on hand. Three weeks ahead it
tells you to order, two weeks before the month starts. **Copy last year’s** fills an empty month from
the same month last year.

**25. Flavor of the week.** **Stock → Website menu → Flavor of the week.** Name it, add a line about it
and its last day. Paste code C (`<div data-levelstone-feature></div>`) where it should show on your
website, alongside the menu code; it disappears after the last day. Copy the ready-made post for
Facebook or Instagram, or tap **Share** on your phone. On **Feedback**, the winning poll flavor has a
**Make it flavor of the week** link.

**26. Booked dates on the catering form.** On **Catering → Website form**, leave **Show booked dates**
on, and set how many events make a day full (1 if you do one event a day). The form on your website
then shows a calendar with full days crossed out, and won’t take requests for them. Only the dates
show, never who booked. Cancelled orders don’t count.

**27. Break-even and the off-season planner.** **Reports → Break-even.** Add each fixed cost (rent,
wages, insurance, loan payments), for one shop or shared, and the months it’s paid; set each shop’s
open months and days a week; and the share of each sale that goes on stock, cups and card fees (your
books suggest one). Each shop then shows what it needs to sell a day, yesterday against it, and how
far ahead or behind the month is; Home shows the same in short. **Off-season planner** uses last year’s
sales for each month to show the slow months’ shortfall and how much to set aside in each good month.
Enter what you’ve set aside so far on Break-even.

**28. What each recipe costs to make.** Open a recipe card and tap **Add what it costs to make**. Add
a line for each thing that goes in: pick it from Stock (it uses Stock’s cost, so a supplier’s price
change shows up here too), or choose **Something else** for cups, lids and straws and type the cost
each. Amounts can be fractions: if a tub makes about 40 scoops, a scoop is 1/40. Enter what it sells
for, and the card shows the cost and what’s left on each sale. **Recipes → Costs and margins** lists
every card, lowest margin first; under 60% is in red. Staff never see costs or prices.

**29. Catering reminders.** The morning before each catering order, everyone who ticked **A catering
order is tomorrow** in **Stock → Alerts** hears the time, the place, the guests and the stock to bring,
with a warning if the shop is short. The customer also gets a short reminder email, if they have an
email address. Untick **Email the customer a reminder the day before** on an order to skip it. Moving
an order to another day sends the reminders again before the new date.

**30. Break-even alerts.** On **Reports → Break-even**, under **Your numbers**, enter how far behind a
shop can get before you hear about it (say $500). Each morning Levelstone checks each shop's month
through yesterday. When a shop is that far behind, you get an alert with how much a day it needs to
finish the month even, at most once a week per shop. Turn **A shop falls behind its break-even** on
or off in **Stock → Alerts**; staff never get these.

**31. Shift notes.** Home has **Shift notes** (staff see **Notes from the last shift**). Type a note
like "Out of mango. Freezer 2 is making a noise." and tap **Leave the note**. Choose **Your shop**
first to leave it for one shop; otherwise every shop sees it. The next person taps **Done** when
it's handled. Notes go away after a week. Staff can delete their own notes; you can delete any.

**32. Menu price suggestions.** **Recipes → Costs and margins** has **Price suggestions**. Set the
margin to keep (like 70%) and how to round (25¢, or $x.49/$x.99). Cards under that margin show the
price that would bring them back up. **Use** changes the price on the card only, so change it in
Square too.

**33. A menu board on the shop TV.** **Stock → Website menu → TV menu boards.** Name the board (like
"Walnut TV"), choose the shop whose stock it shows, and whether sold-out items are hidden or crossed
out, then **Add a board**. Open its link in the TV's web browser (or a Fire TV Stick with Silk, or a
small computer plugged into the TV) and make it full screen. It shows the items ticked under **What's
on the website**, in the same sections, with the flavor of the week, and updates by itself within 30
seconds as things sell out. **New link** stops the old link working; **Turn off** shows "This menu
board is off". Under each board, type a **Special** like "Free sprinkles today" (with a last day if you
like) and it runs across the top of the TV. **Add a photo** (a sundae, this week's flavor) and the TV
shows it for 8 seconds after every 30 seconds of menu.

**34. Take-home pint and quart labels.** **Stock → Print labels → Take-home pint labels.** Pick the flavor,
the container and the label size (76 × 51 mm fits a pint lid). Type the ingredients once, largest
amount first, and tap **Save the ingredients on the card**; next time they're filled in. The label
prints the flavor, size, ingredients, the allergens marked on its recipe card ("Contains: Milk,
Eggs."), the made-on and best-by dates, "Keep frozen", and "Made by Miller's Workz, Anaconda, MT"
(from the address in **Settings → Company**). **Print** sends it to the Nelko; on a phone, **Save as
an image** opens the share sheet for the Nelko app. Check Montana's rules for food you package
yourself before you sell.

**35. The inspection pack.** **Checklists → History → Inspection pack** prints a month (or **Last 90 days**) of
checklists and freezer temperatures for one shop, the days no daily checklist was done, and the
allergen chart from your recipe cards. Untick **Allergen chart** to leave it out. Print it or save it
as a PDF when the health department visits.

**36. Fundraiser nights.** **Fundraisers → Add a fundraiser.** Say who it's for, the day and times,
the share (like 20%) and the shop (or both). Staff see it on their Home that day so they can thank
customers. Afterwards, the fundraiser shows that evening's Square sales (before tax and tips, refunds
taken off) and what to give. When you've paid, enter the date and how (like "Check #1042") and tap
**Mark paid**. The page has a short thank-you note with the totals to print for the group.
Before the night, tap **Make the flyer**: it's a page with the group's name, the day, times, the share,
your address and a QR code. Add a line for supporters, then copy the link to send the group, or open it
and print it for them to hand out. **Stop sharing** turns the link off.

**37. Busy hours, add-ons and the sales estimate.** **Reports → Best sellers → Busy times → Orders an
hour** shows the average number of orders in each hour of each weekday, for planning who works when.
**Add-ons with each item** shows how often each drink gets an add-on, what the add-ons bring in, and
the ones added most. On **Reports → Sales and weather** (and the weather card on Home), each forecast
day has an estimate like "About $1,450", once there are 30 days of sales with weather.

**38. Catering quotes the customer accepts.** Open a catering order and find **Quote for the
customer**. **Email the quote** sends the customer a link to a page with the date, place, guests,
what's included, the total and the deposit (your notes on the order stay private). They type their
name and tap **Accept the quote** or **Decline**, with an optional note. You get a Catering alert,
and the order shows who answered, when, and at what total. If you change the order afterwards, it
says so; **Email it again** asks them to accept the new one. No email for the customer? **Make a link
to send yourself** and text it. After they accept, make and send the deposit invoice as usual.

**39. Events calendar.** **Reports → Events calendar.** Add fairs, parades, school days and big games,
with the days, the shop they're near and whether it happens every year. The week before, they show on
Home (staff see them too), and they're named beside each day on **Sales and weather**. Afterwards,
**How they went** shows each event's sales against a usual day (the same weekdays over the eight weeks
before), like "+65%". **Add it next year** copies it onto the same weekdays next year, and yearly
events not on the calendar yet are listed at the top.

**40. Owner pay planner.** **Reports → Owner pay planner** says how much you can pay yourself today.
It starts from what's in the bank and takes off the bills and payments due in the next 30 days, the
sales tax you've collected but not paid, what the slow months ahead will be short (from the
Off-season planner), and a cushion that always stays in the bank. The cushion starts at a month of
your fixed costs; type your own under **Settings**. Tick **Count invoices customers owe** if you're
sure they'll pay in time. It also shows what you've paid yourself this month. Record your pay as
**Owner draws** (see 7.3) so that number is right.

**41. Text message alerts.** Alerts (step 10: sold out, running low, freezer readings, catering) can also come by
text. The server needs a texting account first:
1. Sign up at twilio.com and buy a phone number (about $1 to $2 a month; each text is about a cent).
   For texts to US phones, Twilio asks you to register the business ("A2P 10DLC" for a local number,
   or "toll-free verification" for an 800 number). Twilio's site walks you through it; it can take a
   few days and has small one-time fees.
2. On the server, add to `/opt/levelstone/app/deploy/.env`: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`
   and `TWILIO_FROM` (your Twilio number, like +14065550100). If Twilio gave you a Messaging Service
   (MG...), put it in `TWILIO_MESSAGING_SERVICE_SID` instead of `TWILIO_FROM`.
3. Restart: `cd /opt/levelstone/app/deploy && docker compose up -d`.
Then each person opens **Stock → Alerts**, types their mobile number, taps **Text me a code** and
types the code back. Only a checked number gets texts. Replying STOP to any text turns texts off for
that number.

**42. Price menu.** **Stock → Price menu** makes a menu to print from your Square items and prices.
Tap **Read prices from Square**, then under **Choose what's on it** untick what shouldn't show, type a
section for each item (Ice cream, Loaded tea, Add-ons) and move them up or down. Add-ons start
hidden. Pick **Letter page** or **Big sign**, tap **Print**, then **I printed it**. From then on,
Levelstone reads your Square prices every night, and when one changes, the page lists what changed
and Home says it's time to reprint.

## Part 8. The monthly routine

1. **Bring everything in:** upload last month's statements for accounts without a live connection.
2. **Clear For review** in **Banking**, and check **Banking → Clean up** for anything it finds.
3. **Reconcile** each bank and card account against its statement: **Reconcile → the account**, enter
   the statement's ending balance, and tick lines until the difference is $0.00.
4. **Look at the reports:** **Reports → Profit and loss** and **Balance sheet**. Sanity checks:
   - `Square` near $0.00.
   - Each bank account matches its statement.
   - Nothing large in *Uncategorized income* or *Uncategorized expense*.
5. **Close the month:** **Close the month** locks it so nothing changes by accident. Changing a
   closed month later needs the closing password.

---

## Part 9. Keep it safe and up to date

### Backups

Nightly, automatic, kept 14 days in `/opt/levelstone/app/deploy/backups`. Copy them off the server
too: connect a NAS (**Settings → Server setup** walks you through it, details in
[SELF-HOSTING.md](app/deploy/SELF-HOSTING.md#connect-a-nas)) or schedule a Proxmox backup of the
container. Make one any time:

```bash
docker compose exec backup sh /backup.sh
```

Restoring is in [SELF-HOSTING.md → Backups](app/deploy/SELF-HOSTING.md#backups).

### Updating

```bash
cd /opt/levelstone/app/deploy
docker compose exec backup sh /backup.sh      # a backup first
cd /opt/levelstone && git pull
cd app/deploy && docker compose up -d --build  # database updates run automatically at start
```

If `git pull` says `Not possible to fast-forward` or `divergent branches`, the server was set up by an
older installer that downloaded only part of the history. Run `git fetch --unshallow origin` once, then
`git pull --ff-only`.

---

## Part 10. The clean-up script (for big fixes)

For fixes across hundreds of lines at once, the server has a script. **It always does a dry run
first**: it prints exactly what it would change, and how each account's total and your net profit
would move, without saving anything. Add `--apply` to the same command to make the changes.

Always make a backup before `--apply`. Run it from `/opt/levelstone/app/deploy`:

```bash
docker compose exec app node scripts/bank-cleanup.js <mode> [--apply]
```

| Mode | What it fixes |
|---|---|
| `--account "Square" --move-file "<file>.csv" --to "Downtown"` | A location's statement uploaded into the Square account: moves it, removes the duplicates, pairs transfers, and turns its payouts into transfers from Square. Add `--rename "Old=New"` to rename an account first, and `--restore-excluded` to bring back lines excluded by mistake |
| `--payouts-in "Downtown" --from "Square"` | "N Activities" payouts filed as sales: records them as transfers from Square |
| `--fix-balance "Downtown" --from-file "<file>.csv"` | An account that doesn't match its statement: restores lines wrongly excluded and enters the opening balance from the file's Balance column |
| `--square-loans "Square"` | Square Loans: re-files the loans as borrowed money and records repayments and the fee (Part 7.2). Check the fee it reports is 10–16% before applying |
| `--refile "Downtown" --matching "Venmo" --to "Owner investment"` | Money in that was filed wrong (Part 7.3): re-files every line mentioning the text, and saves a rule for new ones |

Options:
- `--company "<name>"` when the server has more than one business.
- `--closing-password "<password>"` when any of the dates are in a closed month.

If the dry run shows something you don't expect, don't apply it.

---

## Troubleshooting

- **A balance in the books doesn't match the bank.** Reconcile it (Part 8). Usual causes: a missing
  opening balance, a line excluded as a duplicate that wasn't one (**Banking → the account → Excluded
  → Restore**), or a statement uploaded into the wrong account (**Clean up → Move lines**).
- **Sales look too high.** Look for the same money counted twice: Square payouts filed as sales
  (Part 7.1), your own transfers filed as income (Part 7.3), loans filed as income (Part 7.2), or a
  payment that wasn't matched (Part 7.5).
- **`Square` isn't near $0.00.** Something Square kept or paid out isn't recorded: payouts from a
  location you haven't uploaded, loan repayments (Part 7.2), or a payment recorded into Square that
  really went somewhere else.
- **Server problems** (502, tunnel, email, forms not saving): see
  [SELF-HOSTING.md → Troubleshooting](app/deploy/SELF-HOSTING.md#troubleshooting).
