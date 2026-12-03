import "server-only";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db/client";
import { companyToday, getCompany } from "@/lib/services/company";

/**
 * Request-time context for any component that reads the books. `connection()` keeps the read out of
 * the build-time prerender (Cache Components): call this only inside a <Suspense> boundary.
 * No company yet → the setup screen (S01). Real auth arrives with replica-backend.
 */
export async function appContext() {
  await connection();
  const db = await getDb();
  const company = await getCompany(db);
  if (!company) redirect("/setup");
  return { db, company, today: companyToday(company) };
}
