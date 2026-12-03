import { actionContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { openAttachment } from "@/lib/services/attachments";

/**
 * Download a file from your books. With Supabase Storage this redirects to a 60-second signed URL
 * on Supabase's domain. From the local folder it's always a download (never shown inline), with a
 * sandbox policy, so an uploaded file can't run script on the app's origin.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const [{ db, companyId }, { id }] = await Promise.all([actionContext("read"), params]);
  const a = isUuid(id) ? await openAttachment(db, companyId, id) : null;
  if (!a) return new Response("Not found", { status: 404 });
  if ("redirect" in a.body) return Response.redirect(a.body.redirect, 302);
  const ascii = a.file_name.replace(/[^\x20-\x7e]/g, "_").replace(/[\\"]/g, "_");
  return new Response(new Uint8Array(a.body.bytes), {
    headers: {
      "Content-Type": a.mime_type,
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.file_name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    },
  });
}
