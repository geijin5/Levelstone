import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { buttonStyles } from "@/components/ui/styles";
import { APP_NAME } from "@/lib/brand";
import home from "./home.png";

/**
 * The landing page for signed-out visitors (launch/landing.md). src/proxy.ts rewrites "/" here when
 * there's no session cookie. Every claim is about what the app does today. No proof section until there are real users who agree to be quoted.
 */
export const metadata: Metadata = {
  title: { absolute: `${APP_NAME}: bookkeeping that stays where you left it` },
  description: "Invoices, bills, bank lines and reports for a small business. No ads, no upgrade popups, and nothing sent or changed unless you asked for it.",
};

const FIXES: { title: string; body: string }[] = [
  { title: "Nothing happens without you.", body: "Reminders, rules and scheduled invoices stay off until you set them up. Every save tells you what changed, and what didn’t." },
  { title: "Free, with nothing to upgrade to.", body: "Every feature, for everyone, at no cost. No ads, no upgrade popups, and no cut of what your customers pay you." },
  { title: "Receipts that stay attached.", body: "Add files to any invoice, bill, expense, payment or journal entry. On invoices, bills and expenses you can add them while you’re still filling in the form." },
  { title: "A record you can follow.", body: "An audit log of every change, voids that keep the record, and a closing date with a password so last year stays put." },
  { title: "Export everything in one download.", body: "Your books are yours. Take all of it, any time, in files any accountant can open." },
  { title: "A mileage log you control.", body: "Trips you add, at the rate you choose, nothing tracked in the background." },
];

const STEPS = [
  { title: "Create your books", body: "Sign up, then give your business’s name and the kind of work you do. You start with a list of accounts that suits it." },
  { title: "Add your accounts", body: "One for each bank account and card, with its opening balance." },
  { title: "Bring in your transactions", body: "Upload a statement as CSV, OFX, QFX or .qbo, or connect Square. Each line waits for you, unless a rule you made files it." },
  { title: "Invoice and see where you stand", body: "Send invoices, record what you spend, and read your profit and loss any time. Home keeps a checklist until you’re up and running." },
];

const PARITY = [
  "Estimates, and invoices with a PDF and a link your customer can open",
  "Payments and bank deposits",
  "Bills, and paying several at once",
  "Expenses, checks and card charges, with receipts from your phone’s camera",
  "Bank statement upload and a Square feed, with rules and matching",
  "Card payments on invoices, through your own Stripe account",
  "Reconciliation",
  "Journal entries",
  "P&L, balance sheet, aging, ledger and trial balance",
  "Roles from owner to reports-only, and your accountant",
];

const INCLUDED = [
  "Every feature, with no limits on invoices or customers",
  "Your team and your accountant, each with their own login",
  "Bank statement upload and a Square connection",
  "Card payments on invoices: Stripe’s usual processing fee goes to Stripe, and we add nothing",
];

const FAQ: { q: string; a: string }[] = [
  { q: "Can I bring my books over from the software I use now?", a: "Bank statements, yes: CSV, OFX, QFX or .qbo. Customers, vendors and products too, from a CSV file. Your chart of accounts starts from a ready-made list you can change. For older history, start from a date with opening balances for what customers and vendors owe." },
  { q: "Is there a phone app?", a: "Not in the app stores. Levelstone works in your phone’s browser, and you can add it to your home screen so it opens like an app." },
  { q: "Does it connect to my bank automatically?", a: "No. You download a statement from your bank’s website and upload it: CSV, OFX, QFX or .qbo, and lines you already have are skipped. Square is the exception: connect it once and your sales, fees and payouts come in by themselves. Everything waits for your review." },
  { q: "Can my customers pay invoices by card?", a: "Yes. Set up your own Stripe account from Settings, and every invoice link gets a Pay button. The money goes to your Stripe account and on to your bank; Stripe charges its usual fee, and we take nothing. Each payment is recorded against its invoice for you." },
  { q: "Can my accountant get in?", a: "Yes, at no cost. Invite them by email from Settings → Users and choose the accountant role. They get their own login, and you can remove their access any time." },
  { q: "Is it really free?", a: "Yes. There’s no paid plan and no card needed. If that ever changed, we’d email you at least 30 days ahead, and nothing would be charged without your agreement." },
  { q: "How do I leave?", a: "Delete your account from the Account page, with one confirmation. Take a copy first: Settings → Export your books downloads all of it, attached files included, in one zip." },
  { q: "Does it do payroll or sales tax returns?", a: "No. Keep payroll with your payroll provider and record each run with a journal entry. Sales tax is built in: it adds the tax to invoices and receipts, and keeps track of what you owe each agency. Filing the return is still yours." },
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
            <Link href="/sign-up" className={buttonStyles()}>Get started</Link>
          </nav>
        </div>
      </header>

      <main id="main" className="flex-1">
        {/* 1. Hero */}
        <section aria-labelledby="hero" className="mx-auto max-w-content-max px-4 pt-12 pb-10 sm:px-6 sm:pt-20">
          <div className="max-w-2xl">
            <h1 id="hero" className="text-display">Bookkeeping that stays where you left it.</h1>
            <p className="mt-4 text-lg text-muted">
              Invoices, bills, bank lines and reports for a small business. No ads, no upgrade popups, and nothing sent or changed unless you asked for it.
            </p>
            <div className="mt-6 flex flex-col items-start gap-2">
              <Link href="/sign-up" className={cta}>Get started free</Link>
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
          <h2 id="how" className="text-xl">How to get started</h2>
          <ol className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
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
                  <h3 className="text-base font-semibold">{f.title}</h3>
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
            No trial that runs out, no plan to upgrade to, no card needed. Levelstone is still in beta, so new sign-ups may be limited or by invitation.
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
            <Link href="/sign-up" className={cta}>Get started free</Link>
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
