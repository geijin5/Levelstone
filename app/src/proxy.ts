import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic check only: no session cookie → straight to sign-in, before any rendering.
 * The real check (is the session valid, is the email verified) is in src/lib/auth/session.ts and
 * runs on every request that touches the books; this just saves a round trip.
 */
const PUBLIC = ["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/check-email", "/auth/", "/api/webhooks/", "/api/cron/", "/dev/", "/design"];

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/"))) return NextResponse.next();
  if (req.cookies.has("ledger_session")) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/sign-in";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  // everything except Next's own files and static assets
  matcher: ["/((?!_next/|favicon\.ico|.*\.(?:png|jpg|jpeg|svg|webp|ico|woff2?)$).*)"],
};
