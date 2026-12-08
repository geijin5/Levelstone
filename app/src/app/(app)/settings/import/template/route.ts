import { IMPORT_KINDS, templateCsv, type ImportKind } from "@/lib/import/fields";

/** a sample sheet with the right columns: /settings/import/template?kind=customers */
export function GET(req: Request) {
  const kind = new URL(req.url).searchParams.get("kind") as ImportKind;
  if (!IMPORT_KINDS.includes(kind)) return new Response("Not found", { status: 404 });
  return new Response(templateCsv(kind), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${kind}-import.csv"`, "X-Content-Type-Options": "nosniff" },
  });
}
