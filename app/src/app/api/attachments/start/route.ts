import { NextResponse } from "next/server";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { isUuid } from "@/lib/util/periods";
import { startUpload } from "@/lib/services/attachments";
import { UserError } from "@/lib/services/lists";
import { hit, LIMITS, RateLimited } from "@/lib/auth/rate-limit";
import { sameOrigin } from "@/lib/actions/same-origin";

/**
 * Step 1 of an upload: JSON `{ name, size, transactionId? }` in, `{ id, upload: { url, method,
 * headers } }` out. The browser then sends the file's bytes to `upload.url` itself (your storage
 * bucket in production), and calls /api/attachments/<id>/finish.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const { db, companyId } = await actionContext("write");
  try {
    await hit(await getBaseDb(), LIMITS.uploadsPerCompany(companyId));
    const body = (await req.json().catch(() => null)) as { name?: unknown; size?: unknown; transactionId?: unknown } | null;
    if (!body || typeof body.name !== "string" || typeof body.size !== "number") throw new UserError("Choose a file");
    const txn = body.transactionId == null || body.transactionId === "" ? null : String(body.transactionId);
    if (txn && !isUuid(txn)) throw new UserError("That transaction no longer exists");
    return NextResponse.json(await startUpload(db, companyId, { name: body.name, size: body.size, transactionId: txn }));
  } catch (e) {
    if (e instanceof RateLimited) return NextResponse.json({ error: "Too many uploads this hour. Try again later." }, { status: 429 });
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error(e);
    return NextResponse.json({ error: "The file wasn't saved. Try again." }, { status: 500 });
  }
}
