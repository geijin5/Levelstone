import { NextResponse } from "next/server";
import { actionContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { finishUpload } from "@/lib/services/attachments";
import { UserError } from "@/lib/services/lists";
import { sameOrigin } from "@/lib/actions/same-origin";

/** Step 3: check the file that arrived and make it ready (and attached, with `{ transactionId }`). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const [{ db, companyId }, { id }] = await Promise.all([actionContext("write"), params]);
  try {
    if (!isUuid(id)) throw new UserError("That upload has expired. Try again.");
    // BUG-035: a body of `null` (or a number, or text) is "nothing", not a crash
    const raw: unknown = await req.json().catch(() => null);
    const body = (raw && typeof raw === "object" ? raw : {}) as { transactionId?: unknown };
    const txn = body.transactionId == null || body.transactionId === "" ? null : String(body.transactionId);
    if (txn && !isUuid(txn)) throw new UserError("That transaction no longer exists");
    return NextResponse.json({ id: await finishUpload(db, companyId, id, txn) });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error(e);
    return NextResponse.json({ error: "The file wasn't saved. Try again." }, { status: 500 });
  }
}
