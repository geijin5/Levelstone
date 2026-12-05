import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { UserError } from "@/lib/services/lists";
import { PostingError } from "@/lib/ledger/post";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; message: string; field?: string };

/** turn validation and business errors into a message a form can show; anything else is a real bug */
export function toResult(e: unknown): ActionResult<never> {
  unstable_rethrow(e); // sign-in or setup redirects must reach Next, not the form
  if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
  if (e instanceof PostingError) return { ok: false, message: e.message };
  if (e instanceof ZodError) {
    const i = e.issues[0];
    return { ok: false, message: i.message, field: i.path.join(".") || undefined };
  }
  console.error(e);
  return { ok: false, message: "That didn’t save, and nothing in your books changed. It’s safe to try again." };
}
