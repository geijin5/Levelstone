import { getBaseDb } from "@/lib/db/client";
import { boardPhoto } from "@/lib/services/menu-boards";

/** the photo a shop's TV shows between the menu */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = await boardPhoto(await getBaseDb(), token).catch(() => null);
  if (!p) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  // the address carries the photo's id, so a new photo is a new address and this can be cached
  return new Response(new Uint8Array(p.bytes), { headers: { "content-type": p.mime, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff", "x-robots-tag": "noindex" } });
}
