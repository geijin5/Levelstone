"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, useToast } from "@/components/ui";
import { changeVendorActive } from "../actions";

/** S29 header: start any purchase form for this vendor */
export function NewForVendor({ id }: { id: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>New transaction<ChevronDown aria-hidden className="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><Link href={`/expenses/bills/new?vendor=${id}`}>Bill</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href={`/expenses/expenses/new?vendor=${id}`}>Expense</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href={`/expenses/pay-bills?vendor=${id}`}>Pay bills</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href={`/expenses/vendor-credits/new?vendor=${id}`}>Vendor credit</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Edit, and make inactive (refused while you owe them) or active again */
export function VendorMore({ id, name, active }: { id: string; name: string; active: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [, start] = React.useTransition();
  const toggle = () =>
    start(async () => {
      const r = await changeVendorActive(id, !active);
      if (r && !r.ok) toast({ tone: "danger", title: `${name} wasn't changed`, description: r.message });
      else { toast({ tone: "success", title: active ? `${name} is inactive` : `${name} is active again` }); router.refresh(); }
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary">More<ChevronDown aria-hidden className="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><Link href={`/expenses/vendors/${id}/edit`}>Edit details</Link></DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive={active} onSelect={toggle}>{active ? "Make inactive" : "Make active"}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
