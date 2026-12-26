import type { MetadataRoute } from "next";
import { APP_NAME, BRAND_COLORS } from "@/lib/brand";

/** what a phone needs to put the app on its home screen (lib/pwa.ts links it) */
export function GET() {
  const manifest: MetadataRoute.Manifest = {
    id: "/",
    name: APP_NAME,
    short_name: APP_NAME,
    description: "Bookkeeping for your business",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: BRAND_COLORS.bg,
    theme_color: BRAND_COLORS.bg,
    icons: [
      { src: "/app-icon/192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app-icon/512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/app-icon/512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // press and hold the icon (Android, and desktop Chrome and Edge)
    shortcuts: [
      { name: "Snap a receipt", url: "/expenses/receipt" },
      { name: "Scan stock", url: "/stock/scan" },
      { name: "New invoice", url: "/sales/invoices/new" },
      { name: "Banking", url: "/banking" },
    ],
  };
  return new Response(JSON.stringify(manifest), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" } });
}
