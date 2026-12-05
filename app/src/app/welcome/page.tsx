import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { buttonStyles } from "@/components/ui/styles";
import { APP_NAME } from "@/lib/brand";
import home from "./home.png";

/**
 * The landing page for signed-out visitors (launch/landing.md). src/proxy.ts rewrites "/" here when
 * there's no session cookie. Every claim is about what the app does today; what isn't built says
 * "Coming". No proof section until there are real users who agree to be quoted.
 */
export const metadata: Metadata = {
  title: { absolute: `${APP_NAME}: bookkeeping that stays where you left it` },
  description: "Invoices, bills, bank lines and reports for a small business. No ads, no upgrade popups, and nothing sent or changed unless you did it.",
};

const FIXES: { title: string; body: string; coming?: boolean }[] = [
  { title: "Nothing happens without you.", body: "No automatic emails, reminders or changes to your books. Every save tells you what changed, and what didn’t." },
  { title: "Free, with nothing to upgrade to.", body: "Every feature, for everyone, at no cost. No ads, no upgrade popups, and no cut of what your customers pay you." },
  { title: "Receipts that stay attached.", body: "Add files to any invoice, bill, expense, payment or journal entry. On invoices, bills and expenses you can add them while you’re still filling in the form." },
  { title: "A record you can follow.", body: "An audit log of every change, voids that keep the record, and a closing date with a password so last year stays put." },
  { title: "Export everything in one download.", body: "Your books are yours. Take all of it, any time, in files any accountant can open.", coming: true },
  { title: "A mileage log you control.", body: "Trips you add, at the rate you choose, nothing tracked in the background.", coming: true },
];

const STEPS = [
  { title: "Bring in your bank lines", body: "Connect your bank, or upload a statement as CSV, OFX, QFX or .qbo. Each line waits for you, unless a rule you made files it." },
  { title: "Send invoices, get paid by card", body: "Customers pay from the invoice link, into your own Stripe account, and the payment lands in your books. Nothing goes to a customer until you press Send." },
  { title: "Reconcile and read your reports", body: "Profit and loss, balance sheet, aging and the ledger, on cash or accrual, exported to CSV." },
];

const PARITY = [
  "Invoices with a PDF and a link your customer can open",
  "Payments and bank deposits",
  "Bills, and paying several at once",
  "Expenses, checks and card charges",
  "Bank connections, or statement upload, with rules and matching",
  "Card payments on invoices, through your own Stripe account",
  "Reconciliation",
  "Journal entries",
  "P&L, balance sheet, aging, ledger and trial balance",
  "Roles from owner to reports-only, and your accountant",
];

const INCLUDED = [
  "Every feature, with no limits on invoices or customers",
  "Your team and your accountant, each with their own login",
  "Bank connections and statement upload",
  "Card payments on invoices: Stripe’s usual processing fee goes to Stripe, and we add nothing",
];

const FAQ: { q: string; a: string }[] = [
  { q: "Can I bring my books over from the software I use now?", a: "Bank statements, yes: CSV, OFX, QFX or .qbo. Customers, vendors, products and your chart of accounts go in by hand for now; a CSV import is coming. For older history, start from a date with opening balances for what customers and vendors owe." },
  { q: "Is there a phone app?", a: "Not yet. Levelstone works in your phone’s browser and is laid out for a phone screen." },
  { q: "Does it connect to my bank automatically?", a: "Yes, for most US banks and credit cards. You sign in to your bank in a window run by Plaid, so your bank password never reaches us, and the connection can only read. New transactions wait for your review. You can still upload statements instead." },
  { q: "Can my customers pay invoices by card?", a: "Yes. Set up your own Stripe account from Settings, and every invoice link gets a Pay button. The money goes to your Stripe account and on to your bank; Stripe charges its usual fee, and we take nothing. Each payment is recorded against its invoice for you." },
  { q: "Can my accountant get in?", a: "Yes, at no cost. The accountant role is built; inviting people from inside the app is coming before launch." },
  { q: "Is it really free?", a: "Yes. There’s no paid plan and no card needed. If that ever changed, we’d email you at least 30 days ahead, and nothing would be charged without your agreement." },
  { q: "How do I leave?", a: "Delete your account from the Account page, with one confirmation. Take a copy first: download any report as CSV, or ask us for a full copy of your books. A one-click export is coming." },
  { q: "Does it do payroll or sales tax returns?", a: "No. Keep payroll with your payroll provider and record each run with a journal entry. Sales tax is planned." },
];

const cta = buttonStyles({ size: "lg" });

export default function Welcome() {
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded-md focus:bg-bg focus:px-3 focus:py-2">Skip to content</a>
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-content-max items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2 text-base font-semibold">
            <Image src="/icon.svg" alt="" width={24} height={24} unoptimized />
            {APP_NAME}
          </Link>
          <nav aria-label="Account" className="flex items-center gap-2">
            <Link href="/sign-in" className={buttonStyles({ variant: "ghost" })}>Sign in</Link>
            <Link href="/sign-up" className={buttonStyles()}>Join the beta</Link>
          </nav>
        </div>
      </header>

      <main id="main" className="flex-1">
        {/* 1. Hero */}
        <section aria-labelledby="hero" className="mx-auto max-w-content-max px-4 pt-12 pb-10 sm:px-6 sm:pt-20">
          <div className="max-w-2xl">
            <h1 id="hero" className="text-display">Bookkeeping that stays where you left it.</h1>
            <p className="mt-4 text-lg text-muted">
              Invoices, bills, bank lines and reports for a small business. No ads, no upgrade popups, and nothing sent or changed unless you did it.
            </p>
            <div className="mt-6 flex flex-col items-start gap-2">
              <Link href="/sign-up" className={cta}>Join the free beta</Link>
              <p className="text-sm text-muted">Free. No card needed.</p>
            </div>
          </div>
          <div className="mt-10 overflow-hidden rounded-lg border border-border shadow-card">
            <Image src={home} alt="The Levelstone Home screen for a sample business: money in and out, what customers owe, and bank balances." priority sizes="(min-width: 1280px) 1200px, 100vw" className="h-auto w-full" />
          </div>
        </section>

        {/* 2. The problem */}
        <section aria-labelledby="problem" className="bg-surface">
          <div className="mx-auto max-w-content-max px-4 py-12 sm:px-6">
            <h2 id="problem" className="text-xl">Why another bookkeeping app</h2>
            <div className="mt-6 grid gap-6 md:grid-cols-2">
              <div>
                <h3 className="text-lg">Software that changes under you</h3>
                <p className="mt-2 text-muted">Buttons move. New “smart” features act on your books. Reminders go to customers you never set up. And the product you already pay for keeps asking you to pay for more.</p>
              </div>
              <div>
                <h3 className="text-lg">Prices that only go up</h3>
                <p className="mt-2 text-muted">A low first few months, then a bigger bill, then another. Changing plans or leaving takes a phone call.</p>
              </div>
            </div>
          </div>
        </section>

        {/* 3. How it works */}
        <section aria-labelledby="how" className="mx-auto max-w-content-max px-4 py-12 sm:px-6">
          <h2 id="how" className="text-xl">How it works</h2>
          <ol className="mt-6 grid gap-6 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-lg border border-border p-5">
                <span aria-hidden className="flex size-control-sm items-center justify-center rounded-pill bg-accent-subtle text-sm font-semibold text-accent">{i + 1}</span>
                <h3 className="mt-3 text-lg">{s.title}</h3>
                <p className="mt-2 text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* 4. Features: the fixes first */}
        <section aria-labelledby="features" className="bg-surface">
          <div className="mx-auto max-w-content-max px-4 py-12 sm:px-6">
            <h2 id="features" className="text-xl">What’s different</h2>
            <ul className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {FIXES.map((f) => (
                <li key={f.title} className="rounded-lg border border-border bg-bg p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-semibold">{f.title}</h3>
                    {f.coming && <span className="rounded-pill bg-neutral-subtle px-2 text-xs font-semibold text-muted">Coming</span>}
                  </div>
                  <p className="mt-2 text-sm text-muted">{f.body}</p>
                </li>
              ))}
            </ul>
            <h3 className="mt-10 text-lg">And everything you’d expect</h3>
            <ul className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {PARITY.map((p) => <li key={p} className="border-l-2 border-accent pl-3">{p}</li>)}
            </ul>
          </div>
        </section>

        {/* 5. Pricing */}
        <section aria-labelledby="pricing" className="mx-auto max-w-content-max px-4 py-12 sm:px-6">
          <h2 id="pricing" className="text-xl">Pricing</h2>
          <div className="mt-6 max-w-xl rounded-lg border border-border p-6">
            <h3 className="text-lg">Free</h3>
            <p className="mt-2"><span className="text-display">$0</span> <span className="text-muted">for everyone</span></p>
            <ul className="mt-4 flex flex-col gap-2 text-sm">
              {INCLUDED.map((i) => <li key={i} className="border-l-2 border-accent pl-3">{i}</li>)}
            </ul>
          </div>
          <p className="mt-4 text-sm text-muted">
            No trial that runs out, no plan to upgrade to, no card needed. We’re in beta and keeping it small for now, so places are limited.
          </p>
        </section>

        {/* 6. FAQ */}
        <section aria-labelledby="faq" className="bg-surface">
          <div className="mx-auto max-w-content-max px-4 py-12 sm:px-6">
            <h2 id="faq" className="text-xl">Questions</h2>
            <div className="mt-6 max-w-3xl divide-y divide-border rounded-lg border border-border bg-bg">
              {FAQ.map((f) => (
                <details key={f.q} className="group px-5 py-4">
                  <summary className="cursor-pointer rounded-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">{f.q}</summary>
                  <p className="mt-2 text-muted">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* 7. Final call to action */}
        <section aria-labelledby="last" className="mx-auto max-w-content-max px-4 py-16 text-center sm:px-6">
          <h2 id="last" className="text-xl">Your books, kept steady.</h2>
          <div className="mt-6 flex flex-col items-center gap-3">
            <Link href="/sign-up" className={cta}>Join the free beta</Link>
            <p className="text-sm text-muted">Already have an account? <Link href="/sign-in" className="text-accent underline underline-offset-4">Sign in</Link></p>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <nav aria-label="Legal" className="mx-auto flex max-w-content-max flex-wrap items-center gap-4 px-4 py-6 text-sm text-muted sm:px-6">
          <span>{APP_NAME}</span>
          <Link href="/privacy" className="underline underline-offset-4">Privacy policy</Link>
          <Link href="/terms" className="underline underline-offset-4">Terms</Link>
        </nav>
      </footer>
    </div>
  );
}
