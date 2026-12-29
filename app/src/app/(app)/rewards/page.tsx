import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { BarChart3, Gift, Printer, ScanLine } from "lucide-react";
import { CodeBox } from "@/components/app/code-box";
import { BRAND_COLORS } from "@/lib/brand";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { appUrl } from "@/lib/auth/session";
import { findMembers, rewardsProgram, rewardsStats } from "@/lib/services/rewards";
import { qrSvg } from "@/lib/services/feedback";
import { Card, EmptyState, StatusPill, buttonStyles } from "@/components/ui";
import { CopyText } from "@/components/app/copy-text";
import { rewardsSquareState } from "@/lib/services/rewards-square";
import { SquareRewards } from "./square-card";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { MemberSearch } from "./counter";
import { LinkControls, ProgramForm, TurnOnRewards } from "./setup";

export const metadata: Metadata = { title: "Rewards" };
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

async function Body() {
  const { db, company, today } = await appContext();
  const owner = can(company.role, "write");
  const p = await rewardsProgram(db, company.id);
  if (!p) {
    return <EmptyState title="A rewards club for your regulars" icon={<Gift aria-hidden />}
      body="Customers sign up on their phone from a QR code at the counter and get a punch card that lives on their phone. Staff scan it each visit; after so many, a treat is free. Add a birthday treat and Levelstone emails it to them."
      action={owner ? <TurnOnRewards /> : <span className="text-sm text-muted">Ask the owner to turn it on.</span>} />;
  }
  const [members, stats] = await Promise.all([findMembers(db, company.id, "", 25), rewardsStats(db, company.id, shift(today, -30))]);
  const url = `${appUrl()}/r/${p.token}`;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        <span><strong className="text-lg">{stats.members}</strong> members</span>
        <span><strong className="text-lg">{stats.joined}</strong> joined in the last 30 days</span>
        <span><strong className="text-lg">{stats.visits}</strong> visits</span>
        <span><strong className="text-lg">{stats.treats}</strong> treats given</span>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Members"><MemberSearch initial={members} /></Card>
        {owner && (
          <div className="flex flex-col gap-6">
            <Card title="Sign-up link" action={<StatusPill status={p.enabled ? "open" : "closed"} label={p.enabled ? "Open" : "Paused"} />}>
              <div className="flex flex-col gap-3">
                <div className="flex gap-4">
                  <div className="w-28 shrink-0 rounded bg-white p-1.5" role="img" aria-label="QR code for the sign-up page" dangerouslySetInnerHTML={{ __html: await qrSvg(url) }} />
                  <div className="flex min-w-0 flex-col gap-2 text-sm">
                    <p>Put the QR code on the counter, or the link on your website.</p>
                    <p className="break-all text-xs text-muted" aria-label="Sign-up link">{url}</p>
                    <CopyText value={url} label="Copy the link" />
                    <Link href="/rewards/print" className="flex items-center gap-1.5 text-accent underline"><Printer aria-hidden className="size-4" />Print a counter card</Link>
                  </div>
                </div>
                <LinkControls enabled={p.enabled} />
              </div>
            </Card>
            <Card title="“Check your punches” on your website">
              <div className="flex flex-col gap-3 text-sm">
                <p>Customers type their mobile number or email and get their card’s link by email. Paste one of these into your website once, the same way as the menu (cPanel steps are in the guide).</p>
                <CodeBox label="A. The box right on your page" code={`<iframe id="levelstone-punches" src="${url}/lookup" title="Check your punches" style="width:100%;min-height:340px;border:0" loading="lazy"></iframe>\n<script>addEventListener("message",function(e){if(e.origin==="${new URL(url).origin}"&&e.data&&e.data.levelstoneHeight){document.getElementById("levelstone-punches").style.height=e.data.levelstoneHeight+"px"}});</script>`} />
                <CodeBox label="B. A button" code={`<a href="${url}/lookup" target="_blank" rel="noopener" style="display:inline-block;padding:12px 20px;border-radius:8px;background:${BRAND_COLORS.accent};color:${BRAND_COLORS.onAccent};text-decoration:none;font-weight:600">Check your punches</a>`} />
              </div>
            </Card>
            <Card title="The deal"><ProgramForm p={p} /></Card>
            <Card title="On the Square register"><SquareRewards s={await rewardsSquareState(db, company.id)} canWrite={can(company.role, "write")} /></Card>
          </div>
        )}
      </div>
    </div>
  );
}

export default function RewardsPage() {
  return (
    <>
      <PageHeader title="Rewards" description="A punch card on your customers’ phones, and a birthday treat."
        actions={<><Link href="/rewards/insights" className={buttonStyles({ variant: "secondary" })}><BarChart3 aria-hidden className="size-4" />Insights</Link><Link href="/rewards/scan" className={buttonStyles()}><ScanLine aria-hidden className="size-4" />Scan a card</Link></>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense></PageBody>
    </>
  );
}
