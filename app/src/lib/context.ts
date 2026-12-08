import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getBaseDb } from "@/lib/db/client";
import { userDb } from "@/lib/db/core";
import { requireUser } from "@/lib/auth/session";
import { assertCan, type Action } from "@/lib/auth/permissions";
import { companyToday, getCompany } from "@/lib/services/company";

/**
 * Request-time context for any component that reads the books: the signed-in user, a database
 * handle that runs as that user (RLS applies), and their company. `connection()` keeps the read
 * out of the build-time prerender (Cache Components): call this only inside a <Suspense> boundary.
 * Not signed in → /sign-in. No company yet → the setup screen (S01).
 */
/** the company picked in the account menu's switcher (only honoured while they're a member) */
export const COMPANY_COOKIE = "ledger_company";
const picked = async () => (await cookies()).get(COMPANY_COOKIE)?.value ?? null;

export const appContext = cache(async () => {
  await connection();
  const user = await requireUser();
  const db = userDb(await getBaseDb(), user.id);
  const company = await getCompany(db, await picked());
  if (!company) redirect("/setup");
  return { db, company, user, today: companyToday(company) };
});

/** the same, for server actions, with a permission check (the database checks again) */
export async function actionContext(action: Action = "write") {
  const user = await requireUser();
  const db = userDb(await getBaseDb(), user.id);
  const company = await getCompany(db, await picked());
  if (!company) redirect("/setup");
  assertCan(company.role, action);
  return { db, company, user, companyId: company.id, today: companyToday(company) };
}
