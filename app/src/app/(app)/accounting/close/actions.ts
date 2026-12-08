"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { setClosing } from "@/lib/services/accounting";
import { UserError } from "@/lib/services/lists";
import { monthClose } from "@/lib/services/month-close";

export async function closeMonthAction(month: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new UserError("Choose a month");
    const { db, companyId, today } = await actionContext("manage_company");
    const m = await monthClose(db, companyId, month);
    if (m.end >= today) throw new UserError("You can close a month once it’s over.");
    if (!m.ready) throw new UserError("Finish the checklist first.");
    if (m.closed) throw new UserError(`The books are already closed through ${m.closedThrough}.`);
    await setClosing(db, await getBaseDb(), companyId, { closingDate: m.end });
    revalidatePath("/accounting/close");
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof UserError) return { ok: false, message: e.message };
    console.error(e);
    return { ok: false, message: "The books weren’t closed. Try again." };
  }
}
