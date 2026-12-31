import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER } from "@/lib/auth/staff-pages";

/**
 * Optimistic check only: no session cookie → straight to sign-in (or, at "/", the landing page), before any rendering.
 * The real check (is the session valid, is the email verified) is in src/lib/auth/session.ts and
 * runs on every request that touches the books; this just saves a round trip.
 */
const PUBLIC = ["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/check-email", "/auth/", "/api/webhooks/", "/api/cron/", "/api/health", "/dev/", "/design", "/pay/", "/estimate/", "/portal/", "/invite", "/welcome", "/privacy", "/terms", "/opengraph-image", "/manifest.webmanifest", "/app-icon/", "/menu/", "/sw.js", "/f/", "/book/", "/board/", "/fr/", "/q/"];

/** the page's address, for the staff check in appContext. Always set here, so a browser can't send its own */
function next(req: NextRequest) {
  const headers = new Headers(req.headers);
  if (req.method === "GET" || req.method === "HEAD") headers.set(PATH_HEADER, req.nextUrl.pathname);
  else headers.delete(PATH_HEADER);
  return NextResponse.next({ request: { headers } });
}

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  // only page loads are redirected here. A form post (server action) with no session must reach the
  // server, which answers with a redirect the client router follows; a 307 to HTML here breaks it.
  if (req.method !== "GET" && req.method !== "HEAD") return next(req);
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/"))) return next(req);
  if (req.cookies.has("ledger_session")) return next(req);
  const url = req.nextUrl.clone();
  // a signed-out visitor to the front door gets the landing page, at "/" itself
  if (pathname === "/") {
    url.pathname = "/welcome";
    return NextResponse.rewrite(url);
  }
  url.pathname = "/sign-in";
  url.search = `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  // everything except Next's own files and static assets, and webhooks: those are never redirected, and
  // Next cuts a request that passes through here off at 10 MB, which would spoil a large emailed receipt
  matcher: ["/((?!_next/|api/webhooks/|favicon\.ico|.*\.(?:png|jpg|jpeg|svg|webp|ico|woff2?)$).*)"],
};
