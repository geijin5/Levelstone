import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME } from "@/lib/brand";
import { Contact, Entity, Jurisdiction, LegalPage } from "../legal";

export const metadata: Metadata = { title: "Terms" };

/** Written for a free service in beta. Charging for anything would need new terms, emailed 30 days ahead (see "Changes"). */
export default function TermsPage() {
  return (
    <LegalPage title="Terms">
      <p>
        These terms are the agreement between you and <Entity />, which runs {APP_NAME}. By creating an account, you agree to them. Our <Link href="/privacy" className="text-accent underline underline-offset-4">privacy policy</Link> explains what we do with your data.
      </p>

      <h2>Free</h2>
      <ul>
        <li>{APP_NAME} is free. There’s no paid plan, and we take no cut of the payments your customers make to you.</li>
        <li>We’ll never charge you without your agreement. If we ever offered something paid, we’d tell you at least 30 days ahead, and nothing you use for free today would be taken away to push you to it without that notice and a way to take a full copy of your books.</li>
        <li>{APP_NAME} is in beta, so features may change while we learn from the people using it. We won’t remove a feature that holds your data without telling you first and giving you a way to keep that data.</li>
      </ul>

      <h2>Your account</h2>
      <ul>
        <li>You need to be old enough to make a contract where you live, and at least 18.</li>
        <li>Use your own login. To give someone access, add them to your books with their own login.</li>
        <li>Keep your password to yourself. You’re responsible for what happens under your login, so tell us at <Contact /> if you think someone else has used it.</li>
      </ul>

      <h2>Your books are yours</h2>
      <ul>
        <li>You own everything you put in {APP_NAME}. You give us permission to store it, copy it to backups and show it to the people you’ve given access, only so we can run the service for you.</li>
        <li>We don’t sell it, show ads with it, or use it to train anyone’s models.</li>
        <li>To take a copy, download any report as CSV, or ask us at <Contact /> for a full copy of your books. A one-click export of everything is coming.</li>
        <li>You can delete your account, and the books only you can open, at any time from your Account page.</li>
        <li>You’re responsible for having the right to keep the details of the customers and vendors you enter.</li>
      </ul>

      <h2>Card payments</h2>
      <ul>
        <li>If you take card payments on your invoices, they’re processed by Stripe, in a Stripe account that belongs to your business. You set it up with Stripe and accept Stripe’s own agreement when you do. You’re the seller: Stripe pays you, charges you its fees, and handles refunds and disputes with you under that agreement.</li>
        <li>We pass Stripe what it needs to take each payment (the invoice, the amount, your customer’s email) and record in your books the payments, fees, refunds, disputes and payouts it reports. You respond to disputes in your Stripe dashboard. We don’t hold your money, and we don’t add a fee.</li>
        <li>If Stripe is down, or a payment is recorded late, the money is still in your Stripe account; check there before chasing a customer.</li>
      </ul>

      <h2>Square connection and statements</h2>
      <ul>
        <li>Connecting Square is optional. You sign in on Square’s own page and agree to share read-only access. The connection reads your sales, fees, refunds and payouts; it can’t move money.</li>
        <li>Square and bank statement files sometimes carry transactions late, twice, or not at all. Lines wait for your review before they reach your books; check them against your statements, especially before you reconcile or file anything.</li>
        <li>You can disconnect Square at any time from Banking → Square connection. Lines already brought in stay.</li>
      </ul>

      <h2>It’s a tool, not advice</h2>
      <p>
        {APP_NAME} helps you keep records. It doesn’t give accounting, tax or legal advice, and it doesn’t file anything for you. You’re responsible for your books and your returns; check anything that matters with a qualified accountant.
      </p>

      <h2>Fair use</h2>
      <ul>
        <li>Don’t use {APP_NAME} for anything illegal, including to hide money or deceive the people you invoice.</li>
        <li>Don’t try to reach other people’s books, overload the service, or get around its limits.</li>
        <li>Don’t upload anything that isn’t yours to upload, or that could harm the service or other users, such as malware.</li>
      </ul>
      <p>If you break these terms, we may suspend your account. Unless the law or the risk to others stops us, we’ll tell you why first and give you a chance to fix it, and you’ll still be able to get a full copy of your books.</p>

      <h2>Availability</h2>
      <p>
        We work to keep {APP_NAME} running and your data safe, with daily database backups. But during the beta it’s provided as it is, without promises of uptime. Keep your own copies of anything you can’t afford to lose.
      </p>

      <h2>Liability</h2>
      <p>
        As far as the law allows, we aren’t liable for indirect losses, such as lost profits or a late filing caused by an outage, and our total liability to you is limited to the amount you’ve paid us in the 12 months before the claim. Since {APP_NAME} is free, that’s nothing. Nothing in these terms limits liability that the law doesn’t let us limit.
      </p>

      <h2>Ending</h2>
      <ul>
        <li>You can stop using {APP_NAME} and delete your account at any time.</li>
        <li>If we ever close {APP_NAME}, we’ll email you at least 90 days ahead, and you’ll be able to take a full copy of everything until then.</li>
      </ul>

      <h2>Changes to these terms</h2>
      <p>
        If we change these terms in a way that matters to you, we’ll email you at least 30 days before the change takes effect. If you don’t agree, you can delete your account before then.
      </p>

      <h2>The law that applies</h2>
      <p>
        These terms are governed by the law of <Jurisdiction />, except where the law where you live gives you protections that can’t be signed away.
      </p>

      <h2>Contact</h2>
      <p>Write to <Contact />.</p>
    </LegalPage>
  );
}
