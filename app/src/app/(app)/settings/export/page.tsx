import type { Metadata } from "next";
import { Suspense } from "react";
import { Download } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { Banner, Card, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Export your books" };

async function Body() {
  const { db, company } = await appContext();
  if (!can(company.role, "export_books")) {
    return <Banner tone="info" title="Ask an admin for a copy">Only admins and accountants can download the whole books.</Banner>;
  }
  const counts = (await db.query<{ txns: number; files: number; mb: string }>(
    `select (select count(*)::int from transactions where company_id = $1) as txns,
            (select count(*)::int from attachments where company_id = $1 and upload_status = 'ready') as files,
            (select coalesce(sum(size_bytes), 0) / 1048576.0 from attachments where company_id = $1 and upload_status = 'ready')::numeric(12,1)::text as mb`,
    [company.id],
  )).rows[0];
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-col gap-4">
          <div>
            <h2 className="text-base font-semibold">Everything, in one zip file</h2>
            <p className="mt-1 text-sm text-muted">
              {counts.txns.toLocaleString("en-US")} transaction{counts.txns === 1 ? "" : "s"}, with the journal, your accounts, customers and vendors, products, reconciliations, bank lines{can(company.role, "read_audit") ? ", the audit log" : ""} and every table as stored.
              {counts.files > 0 && ` Plus ${counts.files.toLocaleString("en-US")} attached file${counts.files === 1 ? "" : "s"} (${counts.mb} MB).`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href="/settings/export/download" download className={buttonStyles({})}><Download aria-hidden className="size-4" />Download everything</a>
            {counts.files > 0 && <a href="/settings/export/download?files=no" download className={buttonStyles({ variant: "secondary" })}>Without the attached files</a>}
          </div>
        </div>
      </Card>
      <section aria-labelledby="inside" className="flex flex-col gap-2 text-sm">
        <h2 id="inside" className="text-base font-semibold">What’s inside</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>CSV files that open in any spreadsheet, made to read: the journal, transactions and their lines, the chart of accounts with balances, and your lists.</li>
          <li>A Data folder with every table exactly as it’s stored, for moving to another app or setting the books up again.</li>
          <li>A Files folder with your receipts and bills, and a list saying what each is attached to.</li>
        </ul>
        <p className="text-muted">Tax ID numbers, passwords and bank connection keys stay out. Keep the file somewhere safe; it has everything else in your books.</p>
      </section>
    </div>
  );
}

export default function ExportPage() {
  return (
    <>
      <PageHeader title="Export your books" description="Take a full copy, any time" />
      <PageBody className="flex max-w-3xl flex-col gap-6">
        <Suspense fallback={<TableSkeleton rows={4} />}><Body /></Suspense>
      </PageBody>
    </>
  );
}
