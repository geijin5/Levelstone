"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, useToast } from "@/components/ui";
import { changeCustomerActive } from "../actions";

/** S17 header: start any sales form for this customer */
export function NewForCustomer({ id }: { id: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>New transaction<ChevronDown aria-hidden className="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><Link href={`/sales/invoices/new?customer=${id}`}>Invoice</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href={`/sales/payments/new?customer=${id}`}>Payment</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href={`/sales/receipts/new?customer=${id}`}>Sales receipt</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href={`/sales/credit-memos/new?customer=${id}`}>Credit memo</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Edit, and make inactive (refused while they owe money) or active again */
export function CustomerMore({ id, name, active }: { id: string; name: string; active: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [, start] = React.useTransition();
  const toggle = () =>
    start(async () => {
      const r = await changeCustomerActive(id, !active);
      if (r && !r.ok) toast({ tone: "danger", title: `${name} wasn't changed`, description: r.message });
      else { toast({ tone: "success", title: active ? `${name} is inactive` : `${name} is active again` }); router.refresh(); }
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary">More<ChevronDown aria-hidden className="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><Link href={`/sales/customers/${id}/edit`}>Edit details</Link></DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive={active} onSelect={toggle}>{active ? "Make inactive" : "Make active"}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
