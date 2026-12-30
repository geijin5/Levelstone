import { getBaseDb } from "@/lib/db/client";
import { publicBoard } from "@/lib/services/menu-boards";

/** what a shop's TV shows; it asks every 30 seconds */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const board = await publicBoard(await getBaseDb(), token);
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
  if (!board) return new Response(JSON.stringify({ error: "off" }), { status: 404, headers });
  return new Response(JSON.stringify(board), { headers });
}
