import Image from "next/image";
import Link from "next/link";
import { buttonStyles } from "@/components/ui/styles";
import { APP_NAME } from "@/lib/brand";

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded-md focus:bg-bg focus:px-3 focus:py-2">Skip to content</a>
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-content-max items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2 text-base font-semibold">
            <Image src="/icon.svg" alt="" width={24} height={24} unoptimized />
            {APP_NAME}
          </Link>
          <Link href="/sign-in" className={buttonStyles({ variant: "ghost" })}>Sign in</Link>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6">{children}</main>
      <footer className="border-t border-border">
        <nav aria-label="Legal" className="mx-auto flex max-w-content-max flex-wrap gap-4 px-4 py-6 text-sm text-muted sm:px-6">
          <span>{APP_NAME}</span>
          <Link href="/privacy" className="underline underline-offset-4">Privacy policy</Link>
          <Link href="/terms" className="underline underline-offset-4">Terms</Link>
        </nav>
      </footer>
    </div>
  );
}
