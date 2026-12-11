import { appContext } from "@/lib/context";
import { ACCEPT, listAttachments } from "@/lib/services/attachments";
import { AttachmentPanel } from "./attachment-panel";

/** S52 on a transaction: its files, and a drop zone to add more */
export async function Attachments({ transactionId, canWrite, dropLabel }: { transactionId: string; canWrite: boolean; dropLabel?: string }) {
  const { db, company } = await appContext();
  const [rows, loose] = await Promise.all([
    listAttachments(db, company.id, { transactionId }),
    canWrite ? listAttachments(db, company.id, { unlinked: true }) : Promise.resolve([]),
  ]);
  return (
    <AttachmentPanel
      transactionId={transactionId}
      canWrite={canWrite}
      dropLabel={dropLabel}
      accept={ACCEPT}
      files={rows.map((r) => ({ id: r.id, name: r.file_name, size: r.size_bytes, mime: r.mime_type }))}
      loose={loose.map((r) => ({ id: r.id, name: r.file_name, addedOn: r.added_on }))}
    />
  );
}
