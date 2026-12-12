import type { Metadata } from "next";
import { APP_NAME } from "./brand";

/**
 * Installing on a phone's home screen. Only on pages for the business itself: a customer opening
 * an invoice shouldn't be offered the app.
 */
export const INSTALLABLE: Pick<Metadata, "manifest" | "appleWebApp" | "icons"> = {
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "default" },
  icons: { icon: "/icon.svg", apple: "/app-icon/180.png" },
};
