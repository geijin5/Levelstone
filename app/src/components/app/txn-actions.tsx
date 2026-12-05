"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import {
  Banner, Button, ConfirmDialog, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, Input,
} from "@/components/ui";
import { deleteTxn, voidTxn } from "@/app/(app)/accounting/actions";

/**
 * Void and Delete for a saved transaction. Void keeps the record with zero amounts; delete removes
 * it. Inside a closed period the server asks for the closing password, and the dialog shows a field
 * for it instead of failing.
 */
/** `draft`: a draft invoice isn't in the books, so it can only be deleted, not voided */
export function TxnActions({ id, label, voided, afterDelete, draft = false }: { id: string; label: string; voided: boolean; afterDelete: string; draft?: boolean }) {
  const router = useRouter();
  const [mode, setMode] = React.useState<"void" | "delete" | null>(null);
  const [needsPassword, setNeedsPassword] = React.useState(false);
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();

  function close(open: boolean) {
    if (open) return;
    setMode(null);
    setNeedsPassword(false);
    setPassword("");
    setError(null);
  }

  function confirm() {
    if (!mode) return;
    setError(null);
    start(async () => {
      const r = mode === "void" ? await voidTxn(id, needsPassword ? password : null) : await deleteTxn(id, afterDelete, needsPassword ? password : null);
      if (r && !r.ok) {
        if (r.field === "closingPassword") setNeedsPassword(true);
        setError({ message: r.message, field: r.field });
        return;
      }
      close(false);
      router.refresh();
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" aria-label={`More actions for ${label}`}><MoreHorizontal aria-hidden className="size-4" />More</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {!voided && !draft && <DropdownMenuItem onSelect={() => setMode("void")}>Void</DropdownMenuItem>}
          <DropdownMenuItem destructive onSelect={() => setMode("delete")}>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={mode !== null}
        onOpenChange={close}
        destructive
        loading={pending}
        title={mode === "void" ? `Void ${label}?` : `Delete ${label}?`}
        confirmLabel={mode === "void" ? "Void it" : "Delete it"}
        onConfirm={confirm}
        body={
          <div className="flex flex-col gap-3">
            <p>
              {mode === "void"
                ? "Its amounts come out of your books and reports. The record stays, marked void, so nothing quietly disappears and the number isn't reused."
                : "It's removed from your books and reports for good. The audit log keeps a copy of what it was."}
            </p>
            {error && error.field !== "closingPassword" && <Banner tone="danger" title="Nothing changed">{error.message}</Banner>}
            {needsPassword && (
              <Field label="Closing password" error={error?.field === "closingPassword" ? error.message : undefined}>
                <Input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") confirm(); }} />
              </Field>
            )}
          </div>
        }
      />
    </>
  );
}
