import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getBaseDb } from "@/lib/db/client";
import { createSession, endSession, sessionUser, SESSION_DAYS, type AuthCtx, type SessionUser } from "./service";

import { deviceTrusted, issueTicket, TICKET_SECONDS, TRUST_DAYS, trustDevice, twoStepOn } from "./two-step";

export const SESSION_COOKIE = "ledger_session";
/** between the password and the code */
export const TICKET_COOKIE = "ledger_two_step";
/** "don't ask on this device" */
export const DEVICE_COOKIE = "ledger_device";
const cookieOptions = (maxAge: number) => ({ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge });

/**
 * Links in emails are built from APP_URL, never from the request's Host header (a forged Host
 * would otherwise put an attacker's domain in a password-reset email).
 */
export function appUrl(): string {
  const url = process.env.APP_URL;
  if (url) return url.replace(/\/+$/, "");
  if (process.env.NODE_ENV === "production") throw new Error("APP_URL is not set");
  return "http://localhost:3000";
}

/**
 * client IP for rate limits: the first X-Forwarded-For hop, which Vercel and most hosts set.
 * Behind Cloudflare (TRUST_PROXY=cloudflare, as in the self-hosting setup, where only the tunnel
 * can reach the app) it's Cloudflare's CF-Connecting-IP.
 */
export async function clientIp(): Promise<string> {
  const h = await headers();
  const cf = process.env.TRUST_PROXY === "cloudflare" ? h.get("cf-connecting-ip") : null;
  return (cf ?? h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "unknown").trim().slice(0, 64);
}

export async function authCtx(): Promise<AuthCtx> {
  return { db: await getBaseDb(), appUrl: appUrl(), ip: await clientIp() };
}

/** the signed-in user for this request, or null. Cached per request. */
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return sessionUser(await getBaseDb(), token);
});

export async function requireUser(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  return user;
}

/**
 * The first step is proven (password, emailed link or reset). Signs the person in, or sends them to
 * enter a code if they have two-step sign-in on. Returns where to go. Every sign-in goes through here.
 */
export async function beginSession(userId: string, next = "/"): Promise<string> {
  const db = await getBaseDb();
  const jar = await cookies();
  if ((await twoStepOn(db, userId)) && !(await deviceTrusted(db, userId, jar.get(DEVICE_COOKIE)?.value))) {
    jar.set(TICKET_COOKIE, await issueTicket(db, userId), cookieOptions(TICKET_SECONDS));
    return next === "/" ? "/sign-in/code" : `/sign-in/code?next=${encodeURIComponent(next)}`;
  }
  await startSession(userId);
  return next;
}

/** remember this browser for 30 days, so it isn't asked for a code */
export async function rememberDevice(userId: string) {
  (await cookies()).set(DEVICE_COOKIE, await trustDevice(await getBaseDb(), userId), cookieOptions(TRUST_DAYS * 24 * 3600));
}

/** server actions and route handlers only (cookies can't be set while rendering) */
export async function startSession(userId: string) {
  const ua = (await headers()).get("user-agent");
  const token = await createSession(await getBaseDb(), userId, ua);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, cookieOptions(SESSION_DAYS * 24 * 3600));
  jar.delete(TICKET_COOKIE);
}

export async function stopSession() {
  const user = await currentUser();
  if (user) await endSession(await getBaseDb(), user.sessionId);
  (await cookies()).delete(SESSION_COOKIE);
}

/** only same-site paths, so ?next= can't send someone to another domain */
export function safeNext(next: unknown): string {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}
