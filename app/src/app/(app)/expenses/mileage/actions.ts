"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { UserError } from "@/lib/services/lists";
import { addTrip, deleteTrip, removeMileageRate, repeatTrip, setMileageRate, type TripInput } from "@/lib/services/mileage";

export type ActionResult = { ok: true } | { ok: false; message: string; field?: string };

function toResult(e: unknown): ActionResult {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
  if (e instanceof ZodError) return { ok: false, message: e.issues[0].message, field: String(e.issues[0].path[0] ?? "") };
  console.error(e);
  return { ok: false, message: "That didn’t save. It’s safe to try again." };
}

const done = () => { revalidatePath("/expenses/mileage"); revalidatePath("/reports/profit-and-loss"); };

export async function saveTrip(input: TripInput): Promise<ActionResult> {
  try {
    const { db, companyId, user } = await actionContext("write");
    await addTrip(db, companyId, user.id, input);
  } catch (e) {
    return toResult(e);
  }
  done();
  return { ok: true };
}

export async function tripAgain(id: string): Promise<ActionResult> {
  try {
    const { db, companyId, user, today } = await actionContext("write");
    await repeatTrip(db, companyId, user.id, id, today);
  } catch (e) {
    return toResult(e);
  }
  done();
  return { ok: true };
}

export async function removeTrip(id: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await deleteTrip(db, companyId, id);
  } catch (e) {
    return toResult(e);
  }
  done();
  return { ok: true };
}

export async function saveMileageRate(rateCents: number, from: string | null = null): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await setMileageRate(db, companyId, rateCents, from || null);
  } catch (e) {
    return toResult(e);
  }
  done();
  return { ok: true };
}

export async function deleteMileageRate(from: string | null): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await removeMileageRate(db, companyId, from);
  } catch (e) {
    return toResult(e);
  }
  done();
  return { ok: true };
}
