import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { cookies } from "next/headers";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { appUrl } from "@/lib/auth/session";
import { squareConfigured } from "@/lib/banking/square";
import { connectSquare, squareStart } from "@/lib/services/square-feed";
import { syncConnection } from "@/lib/services/bank-connections";
import { SQUARE_COOKIE } from "@/lib/services/square-cookie";
import { UserError } from "@/lib/services/lists";
import { Forbidden } from "@/lib/auth/permissions";

/**
 * Where Square sends the person back after they approve (or refuse) read-only access. The state
 * must match the cookie set when they pressed Connect, in this browser, for the books they're in.
 * Results go back to the connections page as a short code, never as text from the address bar.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const back = (key: "square" | "square_error", code: string) =>
    new Response(null, { status: 303, headers: { Location: `${appUrl()}/banking/connections?${key}=${encodeURIComponent(code)}` } });

  const jar = await cookies();
  const raw = jar.get(SQUARE_COOKIE)?.value;
  jar.delete({ name: SQUARE_COOKIE, path: "/api/square" });
  if (!squareConfigured()) return back("square_error", "off");
  if (q.get("error")) return back("square_error", "denied");

  let saved: { state?: string; companyId?: string } & Record<string, unknown>;
  try { saved = JSON.parse(Buffer.from(raw ?? "", "base64url").toString("utf8")); } catch { return back("square_error", "expired"); }
  const got = Buffer.from(q.get("state") ?? ""), want = Buffer.from(saved.state ?? "");
  if (!saved.state || got.length !== want.length || !timingSafeEqual(got, want)) return back("square_error", "expired");
  const code = q.get("code");
  if (!code) return back("square_error", "denied");

  let ctx: Awaited<ReturnType<typeof actionContext>>;
  try { ctx = await actionContext("write"); } catch (e) {
    if (e instanceof Forbidden) return back("square_error", "role");
    throw e; // not signed in: Next sends them to sign in
  }
  const { db, companyId } = ctx;
  if (companyId !== saved.companyId) return back("square_error", "switched");
  const start = squareStart.safeParse(saved);
  if (!start.success) return back("square_error", "expired");

  const base = await getBaseDb();
  let id: string;
  try {
    id = await connectSquare(base, db, companyId, code, start.data);
  } catch (e) {
    if (e instanceof UserError) return back("square_error", e.field ?? "failed");
    console.error(`square callback failed: ${(e as Error).message}`);
    return back("square_error", "failed");
  }
  after(async () => {
    try { await syncConnection(base, id); } catch (e) { console.error(`square sync failed: ${(e as Error).message}`); }
  });
  return back("square", start.data.connectionId ? "reconnected" : "connected");
}
