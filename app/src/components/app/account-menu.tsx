"use client";
import Link from "next/link";
import { CircleUser } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui";
import { signOutAction } from "@/app/(auth)/actions";
import { switchCompanyAction } from "@/lib/actions/members";

export function AccountMenu({ email, companies = [], current, staff = false }: { email: string; companies?: { id: string; name: string }[]; current?: string; staff?: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Your account" title="Your account"><CircleUser aria-hidden className="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel><span className="block max-w-60 truncate">{email}</span></DropdownMenuLabel>
        <DropdownMenuSeparator />
        {companies.length > 1 && (
          <>
            <DropdownMenuLabel><span className="text-xs text-muted">Switch company</span></DropdownMenuLabel>
            {companies.map((c) => (
              <DropdownMenuItem key={c.id} disabled={c.id === current} onSelect={() => { void switchCompanyAction(c.id); }}>
                <span className="block max-w-60 truncate">{c.name}{c.id === current ? " (open)" : ""}</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </>
        )}
        {!staff && <DropdownMenuItem asChild><Link href="/settings/users">Users</Link></DropdownMenuItem>}
        <DropdownMenuItem asChild><Link href="/account">Account and password</Link></DropdownMenuItem>
        <DropdownMenuItem onSelect={() => { void signOutAction(); }}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
