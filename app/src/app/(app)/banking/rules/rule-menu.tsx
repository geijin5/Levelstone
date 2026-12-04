"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { Button, ConfirmDialog, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, useToast } from "@/components/ui";
import { deleteRuleAction, moveRuleAction, ruleActiveAction } from "../actions";

/** edit, reorder, switch off or delete one rule */
export function RuleRowMenu({ id, name, active, first, last }: { id: string; name: string; active: boolean; first: boolean; last: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [confirm, setConfirm] = React.useState(false);
  const [, start] = React.useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message?: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) toast({ tone: "danger", title: `${name} wasn't changed`, description: r.message });
      else { toast({ tone: "success", title: done }); router.refresh(); }
    });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={`Actions for ${name}`}><MoreHorizontal aria-hidden className="size-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild><Link href={`/banking/rules/${id}`}>Edit</Link></DropdownMenuItem>
          {!first && <DropdownMenuItem onSelect={() => run(() => moveRuleAction(id, "up"), `${name} moved up`)}>Move up</DropdownMenuItem>}
          {!last && <DropdownMenuItem onSelect={() => run(() => moveRuleAction(id, "down"), `${name} moved down`)}>Move down</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => run(() => ruleActiveAction(id, !active), active ? `${name} is off` : `${name} is on`)}>{active ? "Turn off" : "Turn on"}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onSelect={() => setConfirm(true)}>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${name}?`}
        body="Lines it already filed stay as they are. Lines waiting for review lose its suggestion."
        confirmLabel="Delete rule"
        destructive
        onConfirm={() => run(() => deleteRuleAction(id), `${name} deleted`)}
      />
    </>
  );
}
