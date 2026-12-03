import { NextResponse } from "next/server";
import { actionContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { MAX_BYTES, saveAttachment } from "@/lib/services/attachments";
import { UserError } from "@/lib/services/lists";
import { hit, LIMITS, RateLimited } from "@/lib/auth/rate-limit";
import { getBaseDb } from "@/lib/db/client";

/**
 * Upload one file (multipart: `file`, optional `transactionId`). A route rather than a server
 * action because actions cap request bodies at 1 MB. Same-origin only: browsers send Origin on
 * every POST, and a cross-site page must not be able to upload into someone's books.
 */
export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin || new URL(origin).host !== new URL(req.url).host) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BYTES + 64 * 1024) return NextResponse.json({ error: "That file is larger than 25 MB" }, { status: 413 });
  const { db, companyId } = await actionContext("write");
  try {
    await hit(await getBaseDb(), LIMITS.uploadsPerCompany(companyId));
    const form = await req.formData();
    const file = form.get("file");
    const txn = form.get("transactionId");
    if (!(file instanceof File)) throw new UserError("Choose a file");
    if (txn != null && txn !== "" && !isUuid(String(txn))) throw new UserError("That transaction no longer exists");
    const id = await saveAttachment(db, companyId, { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }, txn ? String(txn) : null);
    return NextResponse.json({ id });
  } catch (e) {
    if (e instanceof RateLimited) return NextResponse.json({ error: "Too many uploads this hour. Try again later." }, { status: 429 });
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error(e);
    return NextResponse.json({ error: "The file wasn't saved. Try again." }, { status: 500 });
  }
}
