"use client";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui";

/** S27 header: every sales form in one place */
export function NewSaleMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>New<ChevronDown aria-hidden className="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><Link href="/sales/invoices/new">Invoice</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/sales/estimates/new">Estimate</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/sales/receipts/new">Sales receipt</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/sales/credit-memos/new">Credit memo</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/sales/customers/new">Customer</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/sales/products/new">Product or service</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
