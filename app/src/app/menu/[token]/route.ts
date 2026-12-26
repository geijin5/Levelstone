import { getBaseDb } from "@/lib/db/client";
import { publicMenu } from "@/lib/services/stock-menu";

/** the website menu's feed: names and in stock or not, for any website to read */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const menu = await publicMenu(await getBaseDb(), token);
  const headers = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "X-Robots-Tag": "noindex" };
  if (!menu) return new Response(JSON.stringify({ error: "This menu link isn’t on." }), { status: 404, headers: { ...headers, "Cache-Control": "no-store" } });
  return new Response(JSON.stringify(menu), { headers: { ...headers, "Cache-Control": "public, max-age=30" } });
}
