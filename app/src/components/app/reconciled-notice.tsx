import type { Queryable } from "@/lib/db/core";
import { editLocks } from "@/lib/services/accounting";
import { Banner } from "@/components/ui";

/**
 * On a saved transaction's page: says up front that it's reconciled, and what that means for
 * changing it, instead of only refusing on save (F10 edge).
 */
export async function ReconciledNotice({ db, companyId, id, voided }: { db: Queryable; companyId: string; id: string; voided: boolean }) {
  if (voided) return null;
  const on = (await editLocks(db, companyId, id)).filter((l) => l.why === "reconciled").map((l) => l.account);
  if (!on.length) return null;
  return (
    <Banner tone="info" title={`Reconciled on ${on.join(" and ")}`}>
      It’s part of a finished reconciliation, so its date and amount on {on.length === 1 ? "that account" : "those accounts"} stay as they are. You can still edit its categories, names and notes. To change the rest, or to void it, undo that reconciliation first.
    </Banner>
  );
}
