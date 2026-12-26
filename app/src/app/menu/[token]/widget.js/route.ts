import { appUrl } from "@/lib/auth/session";
import { menuWidgetJs } from "@/lib/stock/menu-widget";

/** the script the shop's website loads; it reads the feed itself, so it can be cached a while */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return new Response("// not a menu link", { status: 404, headers: { "Content-Type": "text/javascript; charset=utf-8" } });
  return new Response(menuWidgetJs(`${appUrl()}/menu/${token}`), {
    headers: { "Content-Type": "text/javascript; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600", "X-Robots-Tag": "noindex" },
  });
}
