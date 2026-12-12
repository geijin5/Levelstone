import type { Metadata } from "next";
import Link from "next/link";
import { INSTALLABLE } from "@/lib/pwa";
import { APP_NAME } from "@/lib/brand";

export const metadata: Metadata = INSTALLABLE;

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      <header className="px-6 py-5">
        <Link href="/" className="text-base font-semibold text-fg">{APP_NAME}</Link>
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-4 pt-6 pb-16 sm:pt-12">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}
