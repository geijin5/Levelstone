import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import { APP_NAME } from "@/lib/brand";

export const metadata: Metadata = {
  // absolute URLs for the social image; APP_URL is the canonical address in production
  metadataBase: new URL(process.env.APP_URL || "http://localhost:3000"),
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "Bookkeeping for your business",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-bg font-sans text-sm text-fg">{children}</body>
    </html>
  );
}
