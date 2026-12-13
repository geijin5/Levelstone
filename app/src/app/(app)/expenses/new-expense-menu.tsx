"use client";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui";

/** Expenses header: every money-out form in one place */
export function NewExpenseMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>New<ChevronDown aria-hidden className="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><Link href="/expenses/receipt">Snap a receipt</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/expenses/expenses/new">Expense or check</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/expenses/expenses/new?paid=own">Paid with my own money</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/expenses/bills/new">Bill</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/expenses/pay-bills">Pay bills</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/expenses/vendor-credits/new">Vendor credit</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/expenses/vendors/new">Vendor</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
