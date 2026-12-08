import { headers } from "next/headers";
import { connection } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { isServerAdmin, readStatus, selfHosted, serverSteps, type RequestInfo, type Step } from "./server-setup";

/** how the browser reached us, from the request's headers (Cloudflare adds CF-Connecting-IP and CF-Visitor) */
export async function requestInfo(): Promise<RequestInfo> {
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host"))?.split(",")[0].trim().toLowerCase() ?? null;
  const proto = h.get("x-forwarded-proto")?.split(",")[0].trim();
  const https = proto === "https" || (h.get("cf-visitor") ?? "").includes("https");
  // an internal name (app:3000, localhost) says nothing about which address the browser used
  const internal = !host || !host.includes(".") || /^(localhost|127\.|\[::1\])/.test(host);
  return { host: internal ? null : host, https, viaCloudflare: !!h.get("cf-connecting-ip") };
}

/** the checklist for this user, or null when this isn't a self-hosted server or they aren't its owner */
export async function serverSetupFor(user: { id: string; email: string }): Promise<{ steps: Step[]; dismissed: boolean } | null> {
  if (!selfHosted()) return null;
  await connection(); // the checks depend on the time and this request
  const base = await getBaseDb();
  if (!(await isServerAdmin(base, user))) return null;
  const status = await readStatus(base);
  return { steps: serverSteps(status, await requestInfo()), dismissed: !!status.dismissed };
}
