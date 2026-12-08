"use server";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext, COMPANY_COOKIE } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { appUrl, requireUser } from "@/lib/auth/session";
import { hit, LIMITS } from "@/lib/auth/rate-limit";
import type { Role } from "@/lib/auth/permissions";
import { UserError } from "@/lib/services/lists";
import { acceptInvite, cancelInvite, changeRole, companiesOf, inviteMember, removeMember, resendInvite } from "@/lib/services/members";

export type ActionResult = { ok: true } | { ok: false; message: string; field?: string };
function fail(e: unknown): ActionResult {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
  if (e instanceof ZodError) return { ok: false, message: e.issues[0].message, field: String(e.issues[0].path[0] ?? "") };
  console.error(e);
  return { ok: false, message: "That didn’t work. Try again in a minute." };
}
const ok = (): ActionResult => { revalidatePath("/settings/users"); return { ok: true }; };

async function rememberCompany(id: string) {
  (await cookies()).set(COMPANY_COOKIE, id, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 365 * 24 * 3600 });
}

export async function inviteAction(input: { email: string; role: string }): Promise<ActionResult> {
  try {
    const { db, companyId, user } = await actionContext("manage_members");
    await hit(await getBaseDb(), LIMITS.invoiceEmailPerCompany(companyId));
    await inviteMember(db, companyId, user, input as never, { appUrl: appUrl() });
    return ok();
  } catch (e) { return fail(e); }
}

export async function resendInviteAction(id: string): Promise<ActionResult> {
  try {
    const { db, companyId, user } = await actionContext("manage_members");
    await hit(await getBaseDb(), LIMITS.invoiceEmailPerCompany(companyId));
    await resendInvite(db, companyId, user, id, { appUrl: appUrl() });
    return ok();
  } catch (e) { return fail(e); }
}

export async function cancelInviteAction(id: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_members");
    await cancelInvite(db, companyId, id);
    return ok();
  } catch (e) { return fail(e); }
}

export async function changeRoleAction(memberId: string, role: Role): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_members");
    await changeRole(db, companyId, memberId, role);
    return ok();
  } catch (e) { return fail(e); }
}

export async function removeMemberAction(memberId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_members");
    await removeMember(db, companyId, memberId);
    return ok();
  } catch (e) { return fail(e); }
}

/** the invited person joins, and the company opens */
export async function acceptInviteAction(inviteId: string): Promise<ActionResult> {
  let companyId: string;
  try {
    const user = await requireUser();
    companyId = await acceptInvite(await getBaseDb(), inviteId, user);
    await rememberCompany(companyId);
  } catch (e) { return fail(e); }
  redirect("/?joined=1");
}

/** the account menu's company switcher */
export async function switchCompanyAction(companyId: string): Promise<ActionResult> {
  try {
    const user = await requireUser();
    if (!(await companiesOf(await getBaseDb(), user.id)).some((c) => c.id === companyId)) throw new UserError("You don't have access to that company any more.");
    await rememberCompany(companyId);
  } catch (e) { return fail(e); }
  redirect("/");
}
