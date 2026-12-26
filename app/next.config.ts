import type { NextConfig } from "next";
import path from "node:path";

/** APP_URL's host (books.example.com), or null */
function appHost(): string | null {
  try {
    return process.env.APP_URL ? new URL(process.env.APP_URL).host : null;
  } catch {
    return null;
  }
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  poweredByHeader: false,
  // Docker (deploy/): a self-contained server in .next/standalone. Vercel and `next start` don't need it.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const } : {}),
  // bank statements (S07) are sent as text through a server action; they are capped at 3 MB in the service
  experimental: {
    serverActions: {
      bodySizeLimit: "4mb",
      // Behind a proxy or tunnel (Cloudflare Tunnel in deploy/), the host the server sees can differ from the
      // address in the browser, and Next.js then refuses every form as cross-site. The public address is
      // APP_URL, so it's always allowed. Docker passes APP_URL in at build time (deploy/docker-compose.yml).
      allowedOrigins: appHost() ? [appHost()!] : [],
    },
  },
  async headers() {
    const base = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://checkout.stripe.com https://connect.stripe.com; object-src 'none'" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
    ];
    return [
      { source: "/:path*", headers: base },
      // these URLs carry one-time tokens: never send them on as a referrer
      // the camera, for scanning barcodes, on the stock pages only
      { source: "/stock/:path*", headers: [{ key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" }] },
      { source: "/auth/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store" }] },
      { source: "/reset-password", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store" }] },
    ];
  },
  // PGlite ships WASM + data files; load it with Node's require instead of bundling it
  serverExternalPackages: ["@electric-sql/pglite", "subset-font", "harfbuzzjs"],
  // the PDF fonts are read from disk at run time: ship them with the routes that render PDFs
  // (year-end packs: Settings → Taxes and the daily cron job)
  outputFileTracingIncludes: {
    "/sales/**": ["./src/lib/pdf/fonts/*.ttf"], "/pay/**": ["./src/lib/pdf/fonts/*.ttf"], "/estimate/**": ["./src/lib/pdf/fonts/*.ttf"],
    "/settings/**": ["./src/lib/pdf/fonts/*.ttf"], "/api/cron/**": ["./src/lib/pdf/fonts/*.ttf"],
  },
  partialPrefetching: true,
  turbopack: {
    root: path.join(__dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
