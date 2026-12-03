"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, IconButton, useToast } from "@/components/ui";
import { changeAccountActive } from "../actions";

/** per-account actions on the chart of accounts (S13) */
export function AccountRowMenu({ id, name, active, builtIn, canWrite }: { id: string; name: string; active: boolean; builtIn: boolean; canWrite: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [, start] = React.useTransition();
  const toggle = () =>
    start(async () => {
      const r = await changeAccountActive(id, !active);
      if (r && !r.ok) toast({ tone: "danger", title: `${name} wasn't changed`, description: r.message });
      else { toast({ tone: "success", title: active ? `${name} is inactive` : `${name} is active again` }); router.refresh(); }
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`Actions for ${name}`} icon={<MoreHorizontal />} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><Link href={`/accounting/accounts/${id}/register`}>View register</Link></DropdownMenuItem>
        {canWrite && <DropdownMenuItem asChild><Link href={`/accounting/accounts/${id}/edit`}>Edit</Link></DropdownMenuItem>}
        {canWrite && !builtIn && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive={active} onSelect={toggle}>{active ? "Make inactive" : "Make active"}</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
