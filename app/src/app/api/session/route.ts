import { sameOrigin } from "@/lib/actions/same-origin";
import { currentUser, stopSession } from "@/lib/auth/session";

const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

/** "still here", from the idle timer: reading the session also marks it as just used */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return reply(403);
  return reply((await currentUser()) ? 204 : 401);
}

/** the idle timer ran out */
export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return reply(403);
  await stopSession();
  return reply(204);
}
