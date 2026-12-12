import type { Metadata } from "next";
import { APP_NAME } from "@/lib/brand";
import { Contact, Entity, LegalPage } from "../legal";

export const metadata: Metadata = { title: "Privacy policy" };

/**
 * Every statement here was checked against the code on the date above: what the schema stores,
 * what the cleanup job deletes, what account deletion removes (including files, BUG-036), and
 * which outside services receive data. Change the code, change this page.
 */
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      <p>
        {APP_NAME} is run by <Entity />. This page says what we keep about you, why, who else handles it, and how to get it back or deleted. Questions go to <Contact />.
      </p>

      <h2>The short version</h2>
      <ul>
        <li>We keep what you put in your books, so we can show it back to you. That’s the whole business.</li>
        <li>We don’t sell your data, show ads, or use advertising or cross-site tracking cookies.</li>
        <li>Our only cookie keeps you signed in. Plaid’s bank window and Stripe’s payment page are run by those companies, under their own policies.</li>
        <li>Deleting your account deletes the books only you could open, including your uploaded files, straight away.</li>
      </ul>

      <h2>What we keep</h2>
      <ul>
        <li><strong>Your account:</strong> your email address and your password, stored only as a one-way hash we can’t read back.</li>
        <li><strong>Your sign-ins:</strong> a random token in a cookie on your device. On our side we keep a hash of it and the browser description your device sends (its user agent), to help spot misuse. A session ends after a period with no activity that you choose on your Account page (30 minutes unless you change it), after 30 days at most, when you sign out, or when you use “Sign out everywhere” on your Account page.</li>
        <li><strong>Your books:</strong> everything you enter, such as invoices, bills, bank lines and the chart of accounts, and the names, emails and addresses of your customers and vendors. Also the files you attach, and a log of who changed what, and when.</li>
        <li><strong>Bank statements you upload:</strong> the lines in them, saved as bank lines for you to review.</li>
        <li><strong>Banks you connect:</strong> the accounts you chose to bring in (their names and last four digits), their balances, and their transactions. We also keep the access key Plaid gives us to read them, encrypted. You sign in to your bank in Plaid’s window: we never see or keep your bank password, and the connection can only read, never move money.</li>
        <li><strong>Card payments, if you take them:</strong> the ID of your Stripe account, whether Stripe has switched it on, and for each payment its amount, status, Stripe’s fee, any refund or card dispute, plus the amounts of Stripe’s payouts to your bank and whether the bank accepted them. Card details go straight to Stripe and never reach us.</li>
        <li><strong>Emails we send:</strong> which kind of email went out and whether it was delivered. Invoice emails also keep the address they went to, as part of that invoice’s history.</li>
        <li><strong>Invoice links:</strong> when your customer first opens an invoice link, we note the time, so you can see it was opened. Nothing else about them is recorded.</li>
        <li><strong>Your IP address:</strong> used to limit how often anyone can try to sign in, sign up or trigger emails. These counters are deleted within a day and aren’t stored with your account.</li>
      </ul>
      <p>
        We don’t use analytics cookies. If we add a way to count visits, it will be one that doesn’t use cookies or follow you across sites, and it’ll be listed below before it’s switched on.
      </p>

      <h2>Your customers’ and vendors’ details</h2>
      <p>
        The people in your books are your contacts, not ours. You decide what to keep about them, and you’re responsible for having the right to keep it. We handle their details only to run {APP_NAME} for you: to show them to you and your team, and to send the invoices you choose to send.
      </p>

      <h2>Why we use it</h2>
      <ul>
        <li><strong>To run the service you signed up for:</strong> storing your books, signing you in, sending the emails you ask for.</li>
        <li><strong>To keep it safe:</strong> limiting sign-in attempts, keeping the change log, and finding faults.</li>
        <li><strong>Because the law requires it,</strong> where it does: for example, records of payments.</li>
      </ul>

      <h2>Who else handles it</h2>
      <p>These services process data for us, under contracts that limit them to doing so on our instructions:</p>
      <table>
        <thead><tr><th scope="col">service</th><th scope="col">what it does for us</th><th scope="col">what it receives</th></tr></thead>
        <tbody>
          <tr><td>Vercel</td><td>runs the app and its daily cleanup job</td><td>every request, including your IP address, in short-lived logs</td></tr>
          <tr><td>Supabase</td><td>our database and file storage</td><td>everything listed under “What we keep”</td></tr>
          <tr><td>Postmark</td><td>delivers email</td><td>the address and contents of each email we send</td></tr>
          <tr><td>Stripe</td><td>takes card payments on your invoices, if you set them up, into a Stripe account that belongs to your business</td><td>your business name when you set it up; for each payment, the invoice number, the amount, and your customer’s email address so Stripe can send a receipt. We read back each payment’s fee, refunds, disputes and payouts to record them in your books. Stripe gets the rest of your business details and your customers’ card details directly, under its own privacy policy</td></tr>
          <tr><td>Anthropic</td><td>reads receipt photos to fill in the expense for you, if whoever runs this site has switched that on</td><td>the photo or PDF you add in Snap a receipt, and nothing else from your books</td></tr>
          <tr><td>Plaid</td><td>connects to your bank, if you choose to</td><td>what you type into its window to sign in to your bank. It sends us the accounts and transactions you chose. Plaid’s own <a href="https://plaid.com/legal/#end-user-privacy-policy">End User Privacy Policy</a> covers what it collects</td></tr>
        </tbody>
      </table>
      <p>We’ll update this list, and email you, before adding another service that receives your data.</p>

      <h2>How long we keep it</h2>
      <ul>
        <li><strong>While your account exists,</strong> we keep your books, so they’re there when you come back.</li>
        <li><strong>Delete your account</strong> (Account → Delete account) and every company only you could open is erased at once: its transactions, contacts, change log and attached files. Its bank connections are removed at Plaid too, so Plaid stops reading your bank. Your Stripe account belongs to your business and stays open; close it in Stripe if you want to. Books you share with others stay with them; you just leave. If you’re the only admin of shared books, you’ll be asked to make someone else an admin first.</li>
        <li><strong>Backups:</strong> copies of deleted data remain in our database backups until those expire, within 30 days.</li>
        <li><strong>Short-lived records</strong> (sign-in links, reset links, sign-in attempt counters) are deleted by a daily cleanup once they expire.</li>
      </ul>

      <h2>How we protect it</h2>
      <ul>
        <li>Everything travels over HTTPS.</li>
        <li>Every request that touches your books is checked by the database itself, so one company’s rows can’t be read from another’s session.</li>
        <li>Files sit in private storage, reachable only through short-lived links made for someone allowed to see them.</li>
        <li>Passwords and tokens are stored only as hashes. Bank access keys are encrypted, in a place only the server can read.</li>
      </ul>

      <h2>Your rights</h2>
      <p>
        You can see and correct your books in the app at any time, download reports as CSV, and delete your account yourself. A one-click export of everything is coming. Until then, ask us at <Contact /> and we’ll send you a full copy.
      </p>
      <p>
        Depending on where you live, you may also have the right to ask what we hold about you, to object to how we use it, or to complain to your data protection authority. In the EU and UK, that’s your national regulator. Californian residents: we don’t sell or share personal information as the CCPA defines it. Write to <Contact /> and we’ll answer within 30 days.
      </p>

      <h2>Children</h2>
      <p>{APP_NAME} is for running a business and isn’t meant for anyone under 16. We don’t knowingly keep children’s data.</p>

      <h2>Changes to this policy</h2>
      <p>
        If we change what we keep or who handles it, we’ll email you at least 30 days before the change takes effect, and update the date at the top.
      </p>
    </LegalPage>
  );
}
