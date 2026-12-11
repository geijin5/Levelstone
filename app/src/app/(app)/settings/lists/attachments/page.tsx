import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { ACCEPT, listAttachments } from "@/lib/services/attachments";
import { EmptyState, Table, TBody, Td, Th, THead, Tr, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { TYPE_LABEL, txnHref } from "@/components/app/txn-view";
import { fileSize } from "@/lib/util/file-size";
import { AttachTo, DeleteAttachment, UploadUnlinked } from "./attachment-list-actions";

export const metadata: Metadata = { title: "Attachments" };
type SP = Promise<{ show?: string }>;

/** S52: every file in your books, and what it's attached to */
async function List({ searchParams }: { searchParams: SP }) {
  const { db, company } = await appContext();
  const { show } = await searchParams;
  const unlinked = show === "unlinked";
  const rows = await listAttachments(db, company.id, { unlinked });
  const canWrite = can(company.role, "write");
  return (
    <div className="flex flex-col gap-4">
      {canWrite && <UploadUnlinked accept={ACCEPT} />}
      <nav aria-label="Filter attachments" className="flex gap-2">
        {[["", "All files"], ["unlinked", "Not attached to anything"]].map(([k, l]) => (
          <Link key={k} href={k ? `?show=${k}` : "/settings/lists/attachments"} aria-current={(unlinked ? "unlinked" : "") === k ? "page" : undefined}
            className="rounded-pill border border-border-strong px-3 py-1 text-sm hover:bg-surface aria-[current=page]:border-accent aria-[current=page]:bg-accent-subtle aria-[current=page]:font-semibold aria-[current=page]:text-accent">{l}</Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <EmptyState title={unlinked ? "Every file is attached to something" : "No files yet"} body="Receipts and bills you attach to transactions are kept here. You can also upload them first and attach them later." />
      ) : (
        <div className="rounded-lg border border-border">
          <Table>
            <caption className="sr-only">Attachments</caption>
            <THead><tr><Th>File</Th><Th className="hidden md:table-cell">Attached to</Th><Th numeric className="hidden sm:table-cell">Size</Th><Th className="hidden sm:table-cell">Added</Th><Th><span className="sr-only">Actions</span></Th></tr></THead>
            <TBody>
              {rows.map((a) => (
                <Tr key={a.id}>
                  <Td className="max-w-80">
                    <a href={`/api/attachments/${a.id}`} download className="text-accent wrap-anywhere underline-offset-2 hover:underline">{a.file_name}</a>
                    <span className="block text-xs text-muted md:hidden">{a.links.length ? a.links.map((l) => `${TYPE_LABEL[l.txn_type]}${l.doc_number ? ` ${l.doc_number}` : ""}`).join(", ") : "Not attached"}</span>
                  </Td>
                  <Td className="hidden md:table-cell">
                    {a.links.length === 0 ? <span className="text-muted">Not attached</span> : a.links.map((l) => (
                      <Link key={l.transaction_id} href={txnHref(l.txn_type, l.transaction_id)} className="block text-accent hover:underline">{TYPE_LABEL[l.txn_type]}{l.doc_number ? ` ${l.doc_number}` : ""} · <span className="num">{formatDate(l.txn_date)}</span></Link>
                    ))}
                  </Td>
                  <Td numeric className="hidden sm:table-cell">{fileSize(a.size_bytes)}</Td>
                  <Td className="num hidden whitespace-nowrap sm:table-cell">{formatDate(a.added_on)}</Td>
                  <Td className="text-right whitespace-nowrap">{canWrite && <>{a.links.length === 0 && <AttachTo id={a.id} name={a.file_name} />}<DeleteAttachment id={a.id} name={a.file_name} linked={a.links.length} /></>}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export default function AttachmentsPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Attachments" description="Receipts, bills and other files in your books" />
      <PageBody className="flex max-w-6xl flex-col gap-4">
        <Suspense fallback={<TableSkeleton />}><List searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
