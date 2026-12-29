"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Mail, Phone } from "lucide-react";
import { Button, Card, buttonStyles, formatDate, useToast } from "@/components/ui";
import type { RequestRow } from "@/lib/services/catering-requests";
import { declineRequestAction } from "./actions";

const time = (t: string | null) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return ` at ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };

/** new requests from the website's form, to book or decline */
export function Requests({ rows, canAct }: { rows: RequestRow[]; canAct: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  return (
    <Card title={`${rows.length} new ${rows.length === 1 ? "request" : "requests"} from your website`}>
      <ul className="flex flex-col divide-y divide-border" aria-label="Catering requests">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col gap-1 text-sm">
              <span className="font-semibold">{r.name}: {formatDate(r.event_date)}{time(r.start_time)}{r.guests ? `, ${r.guests} guests` : ""}</span>
              {(r.place || r.location) && <span className="text-muted">{[r.place, r.location ? `from ${r.location}` : null].filter(Boolean).join(" · ")}</span>}
              {r.details && <span className="whitespace-pre-wrap">{r.details}</span>}
              <span className="flex flex-wrap gap-x-4 gap-y-1">
                {r.email && <a href={`mailto:${r.email}`} className="inline-flex items-center gap-1 text-accent underline"><Mail aria-hidden className="size-4" />{r.email}</a>}
                {r.phone && <a href={`tel:${r.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 text-accent underline"><Phone aria-hidden className="size-4" />{r.phone}</a>}
              </span>
            </div>
            {canAct && (
              <div className="flex shrink-0 gap-2">
                <Link href={`/catering/new?request=${r.id}`} className={buttonStyles({ size: "sm" })}>Book it</Link>
                <Button size="sm" variant="ghost" loading={busy === r.id} onClick={async () => {
                  if (!confirm(`Decline ${r.name}’s request? Let them know yourself: Levelstone doesn’t message them.`)) return;
                  setBusy(r.id);
                  const res = await declineRequestAction(r.id);
                  setBusy(null);
                  if (!res.ok) return toast({ tone: "danger", title: res.message });
                  toast({ tone: "success", title: "Declined" });
                  router.refresh();
                }}>Decline</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
