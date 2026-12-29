import { actionContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { recipePhoto } from "@/lib/services/recipes";

/** a recipe card's photo, for anyone in the business (shop staff included) */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const { db, companyId } = await actionContext("self");
  const p = await recipePhoto(db, companyId, id).catch(() => null);
  if (!p) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(p.bytes), {
    headers: { "content-type": p.mime, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" },
  });
}
