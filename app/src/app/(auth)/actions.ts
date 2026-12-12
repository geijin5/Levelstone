"use server";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { UserError } from "@/lib/services/lists";
import {
  changePassword, confirmEmailLink, deleteAccount, endAllSessions, requestPasswordReset, requestSignInLink,
  resetPassword, setIdleMinutes, signInWithPassword, signUp,
} from "@/lib/auth/service";
import { authCtx, requireUser, safeNext, startSession, stopSession } from "@/lib/auth/session";
import { cookies } from "next/headers";
import { SESSION_COOKIE } from "@/lib/auth/session";

export type FormState = { error?: string; field?: string; email?: string; done?: boolean };

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

function fail(e: unknown, email?: string): FormState {
  unstable_rethrow(e);
  if (e instanceof UserError) return { error: e.message, field: e.field, email };
  if (e instanceof ZodError) return { error: e.issues[0].message, email };
  console.error(e);
  return { error: "That one’s on us, not you. Try again in a minute.", email };
}

export async function signUpAction(_: FormState, f: FormData): Promise<FormState> {
  const email = str(f, "email");
  try {
    await signUp(await authCtx(), { email, password: str(f, "password") });
  } catch (e) {
    return fail(e, email);
  }
  redirect("/check-email?for=sign-up");
}

export async function signInAction(_: FormState, f: FormData): Promise<FormState> {
  const email = str(f, "email");
  try {
    const r = await signInWithPassword(await authCtx(), { email, password: str(f, "password") });
    if (!r.ok) {
      return r.reason === "unverified"
        ? { error: "Confirm your email first. We just sent you a new link.", email }
        : { error: "That email and password don't match an account.", email };
    }
    await startSession(r.userId);
  } catch (e) {
    return fail(e, email);
  }
  redirect(safeNext(f.get("next")));
}

export async function signInLinkAction(_: FormState, f: FormData): Promise<FormState> {
  const email = str(f, "email");
  try {
    await requestSignInLink(await authCtx(), { email });
  } catch (e) {
    return fail(e, email);
  }
  redirect("/check-email?for=sign-in");
}

export async function forgotPasswordAction(_: FormState, f: FormData): Promise<FormState> {
  const email = str(f, "email");
  try {
    await requestPasswordReset(await authCtx(), { email });
  } catch (e) {
    return fail(e, email);
  }
  redirect("/check-email?for=reset");
}

/** the button on /auth/confirm: a POST, so link scanners that open emails can't use the token up */
export async function confirmLinkAction(_: FormState, f: FormData): Promise<FormState> {
  const kind = str(f, "kind") === "sign_in" ? "sign_in" : "verify_email";
  try {
    const userId = await confirmEmailLink(await authCtx(), str(f, "token"), kind);
    if (!userId) return { error: "This link has expired or was already used." };
    await startSession(userId);
  } catch (e) {
    return fail(e);
  }
  redirect("/");
}

export async function resetPasswordAction(_: FormState, f: FormData): Promise<FormState> {
  if (str(f, "password") !== str(f, "confirm")) return { error: "The two passwords don't match", field: "confirm" };
  try {
    const userId = await resetPassword(await authCtx(), str(f, "token"), str(f, "password"));
    if (!userId) return { error: "This reset link has expired or was already used. Ask for a new one." };
    await startSession(userId);
  } catch (e) {
    return fail(e);
  }
  redirect("/");
}

export async function signOutAction() {
  await stopSession();
  redirect("/sign-in");
}

export async function signOutEverywhereAction() {
  const user = await requireUser();
  const ctx = await authCtx();
  await endAllSessions(ctx.db, user.id);
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/sign-in?signed-out=everywhere");
}

export async function changePasswordAction(_: FormState, f: FormData): Promise<FormState> {
  if (str(f, "next") !== str(f, "confirm")) return { error: "The two new passwords don't match", field: "confirm" };
  try {
    await changePassword(await authCtx(), await requireUser(), str(f, "current"), str(f, "next"));
  } catch (e) {
    return fail(e);
  }
  return { done: true };
}

export async function setIdleAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const user = await requireUser();
    await setIdleMinutes((await authCtx()).db, user.id, Number(str(f, "minutes") || NaN));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/", "layout"); // the timer in every layout reads it
  return { done: true };
}

export async function deleteAccountAction(_: FormState, f: FormData): Promise<FormState> {
  if (str(f, "confirm").trim().toUpperCase() !== "DELETE") return { error: "Type DELETE to confirm", field: "confirm" };
  try {
    await deleteAccount(await authCtx(), await requireUser(), str(f, "password"));
  } catch (e) {
    return fail(e);
  }
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/sign-in?deleted=1");
}
