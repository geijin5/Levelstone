import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { getMember, rewardsProgram } from "@/lib/services/rewards";
import { Banner, formatDate } from "@/components/ui";
import { PageBody, TableSkeleton } from "@/components/app/page-header";
import { MemberActions, PhoneControl, RemoveMember } from "./member-actions";

export const metadata: Metadata = { title: "Rewards member" };
const KIND: Record<string, string> = { joined: "Joined", punch: "Punched", free_used: "Free treat", birthday_used: "Birthday treat" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const when = (ts: string, tz: string) => new Date(ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz });

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today, user }, { id }] = await Promise.all([appContext(), params]);
  if (!isUuid(id)) notFound();
  const [m, p] = await Promise.all([getMember(db, company.id, id, today, user.id), rewardsProgram(db, company.id)]);
  if (!m || !p) notFound();
  const last = m.events[0];
  const canUndo = !!last && last.kind !== "joined" && last.mine && last.recent;
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-5">
      <Link href="/rewards/scan" className="text-sm text-accent underline">Scan another card</Link>
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.name}</h1>
        <p className="text-sm text-muted">{m.email ?? "Joined at the register (no email yet)"} · member since {formatDate(m.created_at.slice(0, 10))}{m.birth_month ? ` · birthday ${MONTHS[m.birth_month - 1]} ${m.birth_day}` : ""}</p>
        <PhoneControl id={m.id} phone={m.phone} />
        {m.square_linked && <p className="text-xs text-muted">On the Square register as: {m.square_status ?? "updating…"}</p>}
      </header>
      {!p.enabled && <Banner tone="info" title="The club is paused. You can still punch cards and give treats." />}
      {m.birthday && !m.birthday.used && p.birthday_enabled && <Banner tone="success" title={`Birthday treat time: ${p.birthday_reward}, through ${formatDate(m.birthday.to)}`} />}
      <div className="flex flex-wrap justify-center gap-2 rounded-xl border border-border p-4" role="img" aria-label={`${m.punches} of ${p.punches_needed} punches`}>
        {Array.from({ length: p.punches_needed }, (_, i) => <span key={i} aria-hidden className={`size-8 rounded-full border-2 ${i < m.punches ? "border-accent bg-accent" : "border-border"}`} />)}
        <p className="w-full text-center text-sm">{m.punches} of {p.punches_needed} · {p.punches_needed - m.punches} to go for {p.reward}</p>
      </div>
      <MemberActions id={m.id} freeWaiting={m.free_waiting} birthday={m.birthday ? (m.birthday.used ? "used" : "ready") : null} canUndo={canUndo} reward={p.reward} birthdayReward={p.birthday_reward} />
      <section aria-labelledby="hist" className="flex flex-col gap-2">
        <h2 id="hist" className="text-sm font-semibold">Recent</h2>
        <ul className="flex flex-col divide-y divide-border text-sm">
          {m.events.map((e) => <li key={e.id} className="flex justify-between py-1.5"><span>{KIND[e.kind] ?? e.kind}{e.kind === "punch" && e.qty > 1 ? ` ×${e.qty}` : ""}{e.square ? " · Square sale" : ""}</span><span className="text-muted">{when(e.created_at, company.timezone)}</span></li>)}
        </ul>
      </section>
      {can(company.role, "write") && <RemoveMember id={m.id} name={m.name} />}
    </div>
  );
}

export default function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  return <PageBody><Suspense fallback={<TableSkeleton rows={5} />}><Body params={params} /></Suspense></PageBody>;
}
