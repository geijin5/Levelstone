"use server";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { UserError } from "@/lib/services/lists";
import {
  changePassword, confirmEmailLink, deleteAccount, endAllSessions, requestPasswordReset, requestSignInLink,
  resetPassword, setIdleMinutes, signInWithPassword, signUp,
} from "@/lib/auth/service";
import { authCtx, beginSession, rememberDevice, requireUser, safeNext, SESSION_COOKIE, startSession, stopSession, TICKET_COOKIE } from "@/lib/auth/session";
import { confirmTwoStep, finishTwoStep, renewBackupCodes, startTwoStep, stopTwoStep } from "@/lib/auth/two-step";
import { qrPath } from "@/lib/util/qr";
import { cookies } from "next/headers";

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
  let to: string;
  try {
    const r = await signInWithPassword(await authCtx(), { email, password: str(f, "password") });
    if (!r.ok) {
      return r.reason === "unverified"
        ? { error: "Confirm your email first. We just sent you a new link.", email }
        : { error: "That email and password don't match an account.", email };
    }
    to = await beginSession(r.userId, safeNext(f.get("next")));
  } catch (e) {
    return fail(e, email);
  }
  redirect(to);
}

/** the second step: a code from the app, or a backup code */
export async function twoStepAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const userId = await finishTwoStep(await authCtx(), (await cookies()).get(TICKET_COOKIE)?.value, str(f, "code"));
    if (!userId) return { error: "That took too long, so you’ll need to sign in again.", field: "ticket" };
    if (f.get("remember")) await rememberDevice(userId);
    await startSession(userId);
  } catch (e) {
    return fail(e);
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
  let to: string;
  try {
    const userId = await confirmEmailLink(await authCtx(), str(f, "token"), kind);
    if (!userId) return { error: "This link has expired or was already used." };
    to = await beginSession(userId);
  } catch (e) {
    return fail(e);
  }
  redirect(to);
}

export async function resetPasswordAction(_: FormState, f: FormData): Promise<FormState> {
  if (str(f, "password") !== str(f, "confirm")) return { error: "The two passwords don't match", field: "confirm" };
  let to: string;
  try {
    const userId = await resetPassword(await authCtx(), str(f, "token"), str(f, "password"));
    if (!userId) return { error: "This reset link has expired or was already used. Ask for a new one." };
    to = await beginSession(userId);
  } catch (e) {
    return fail(e);
  }
  redirect(to);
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

// two-step sign-in, on the Account page ------------------------------------------------------

export type TwoStepState = FormState & { /** to scan, or type in */ setup?: { secret: string; path: string; size: number }; /** shown once */ codes?: string[] };

export async function startTwoStepAction(_: TwoStepState, f: FormData): Promise<TwoStepState> {
  try {
    const { secret, url } = await startTwoStep(await authCtx(), await requireUser(), str(f, "password"));
    return { setup: { secret, ...qrPath(url) } };
  } catch (e) {
    return fail(e);
  }
}

export async function confirmTwoStepAction(_: TwoStepState, f: FormData): Promise<TwoStepState> {
  try {
    return { codes: await confirmTwoStep(await authCtx(), await requireUser(), str(f, "code")) };
  } catch (e) {
    return fail(e);
  }
}

export async function renewCodesAction(_: TwoStepState, f: FormData): Promise<TwoStepState> {
  try {
    return { codes: await renewBackupCodes(await authCtx(), await requireUser(), str(f, "code")) };
  } catch (e) {
    return fail(e);
  }
}

export async function stopTwoStepAction(_: TwoStepState, f: FormData): Promise<TwoStepState> {
  try {
    await stopTwoStep(await authCtx(), await requireUser(), str(f, "password"), str(f, "code"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/account");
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
