import { NextResponse } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { isUuid } from "@/lib/util/periods";
import { acceptLocalUpload } from "@/lib/services/attachments";
import { UserError } from "@/lib/services/lists";
import { usesSupabase } from "@/lib/storage/files";
import { sameOrigin } from "@/lib/actions/same-origin";

/**
 * Step 2 when files are kept in the local folder (development and tests). With Supabase Storage
 * the browser sends the bytes to your bucket's signed URL instead, and this route is closed.
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (usesSupabase()) return new Response("Not found", { status: 404 });
  if (!sameOrigin(req)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const { id } = await params;
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!isUuid(id) || !token || !req.body) return NextResponse.json({ error: "That upload has expired. Try again." }, { status: 400 });
  try {
    await acceptLocalUpload(await getBaseDb(), id, token, req.body);
    return new Response(null, { status: 204 });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error(e);
    return NextResponse.json({ error: "The file wasn't saved. Try again." }, { status: 500 });
  }
}
