"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, IconButton, useToast } from "@/components/ui";
import { changeItemActive } from "../actions";

/** S19 row: edit, start an invoice with it, make inactive or active */
export function ItemMenu({ id, name, active }: { id: string; name: string; active: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [, start] = React.useTransition();
  const toggle = () =>
    start(async () => {
      const r = await changeItemActive(id, !active);
      if (r && !r.ok) toast({ tone: "danger", title: `${name} wasn't changed`, description: r.message });
      else { toast({ tone: "success", title: active ? `${name} is inactive` : `${name} is active again` }); router.refresh(); }
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`Actions for ${name}`} icon={<MoreHorizontal />} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><Link href={`/sales/products/${id}/edit`}>Edit</Link></DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive={active} onSelect={toggle}>{active ? "Make inactive" : "Make active"}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
