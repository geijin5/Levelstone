import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { can } from "@/lib/auth/permissions";
import { hit, LIMITS, RateLimited } from "@/lib/auth/rate-limit";
import { memberEmails } from "@/lib/services/accounting";
import { exportBooks } from "@/lib/services/export-books";
import { zipStream } from "@/lib/util/zip";

/** the whole books as one zip, streamed so a large file folder doesn't sit in memory */
export async function GET(req: Request) {
  const { db, company, today } = await actionContext("export_books");
  const base = await getBaseDb();
  try {
    await hit(base, LIMITS.exportsPerCompany(company.id));
  } catch (e) {
    if (e instanceof RateLimited) return new Response("Too many downloads in the last hour. Try again later.", { status: 429, headers: { "Retry-After": String(e.retryAfterSec) } });
    throw e;
  }
  const files = new URL(req.url).searchParams.get("files") !== "no";
  const emails = await memberEmails(base, company.id);
  const stream = zipStream(exportBooks(db, company.id, { includeAudit: can(company.role, "read_audit"), includeFiles: files, emails }));
  const name = `${company.name} books ${today}.zip`;
  const ascii = name.replace(/[^\w .()-]+/g, "_");
  return new Response(stream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
