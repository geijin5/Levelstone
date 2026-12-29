"use client";
import { showPhone } from "@/lib/phone";
import * as React from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { Input } from "@/components/ui";
import type { MemberRow } from "@/lib/services/rewards";
import { findMembersAction } from "./actions";

/** find a member by name or email, when they don't have their card handy */
export function MemberSearch({ initial }: { initial: MemberRow[] }) {
  const [q, setQ] = React.useState("");
  const [rows, setRows] = React.useState(initial);
  const seq = React.useRef(0);
  React.useEffect(() => {
    const n = ++seq.current;
    const t = setTimeout(async () => {
      const r = await findMembersAction(q);
      if (n === seq.current && r.ok) setRows(r.data ?? []);
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="flex flex-col gap-3">
      <label className="relative block max-w-md">
        <span className="sr-only">Find a member</span>
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or phone" className="pl-9" />
      </label>
      {rows.length ? (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border" aria-label="Members">
          {rows.map((m) => (
            <li key={m.id}>
              <Link href={`/rewards/${m.id}`} className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-surface-sunken">
                <span className="flex min-w-0 flex-col"><span className="font-medium">{m.name}</span><span className="truncate text-xs text-muted">{m.email ?? showPhone(m.phone)}</span></span>
                <span className="shrink-0 text-sm">{m.free_waiting > 0 ? <strong>{m.free_waiting} free</strong> : `${m.punches} punches`}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">{q ? "No one by that name or email." : "No members yet."}</p>}
    </div>
  );
}

