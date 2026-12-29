"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banner, Checkbox, useToast } from "@/components/ui";
import { SquareSignInAgain } from "@/app/(app)/banking/connections/square-connect";
import type { RewardsSquareState } from "@/lib/services/rewards-square";
import { setRewardsAutoJoinAction, setRewardsSquareAction } from "./actions";

/** the rewards on the Square register: on or off, and what's needed */
export function SquareRewards({ s, canWrite }: { s: RewardsSquareState; canWrite: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  if (!s.connection)
    return <p className="text-sm">Connect Square in <Link href="/banking/connections" className="text-accent underline">Banking</Link>, and members’ rewards show on the Square register when you add them to a sale.</p>;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div>
        <Checkbox checked={s.on} disabled={!canWrite || busy} label="Show rewards on the Square register, and count Square sales"
          onCheckedChange={async (v) => {
            setBusy(true);
            const r = await setRewardsSquareAction(v === true);
            setBusy(false);
            if (!r.ok) return toast({ tone: "danger", title: r.message });
            router.refresh();
          }} />
        <p className="ml-7 text-muted">Each member is found in Square by their mobile number or email, or added, and their punches and treats show in the note on their Square profile, as a line starting “Rewards:”. Members with a treat waiting are also in the group <strong>Rewards: treat ready</strong>.</p>
      </div>
      {s.on && (
        <div>
          <Checkbox checked={s.auto_join} disabled={!canWrite || busy} label="Sign up customers added to a Square sale"
            onCheckedChange={async (v) => {
              setBusy(true);
              const r = await setRewardsAutoJoinAction(v === true);
              setBusy(false);
              if (!r.ok) return toast({ tone: "danger", title: r.message });
              router.refresh();
            }} />
          <p className="ml-7 text-muted">When the cashier adds a customer with a mobile number or email to a sale, they join the club and that sale is their first punch. With an email, they get their card. To add a birthday, they sign up from the QR code with the same number. Only sales from when this is switched on.</p>
        </div>
      )}
      {s.on && s.connection.needs_sign_in && (
        <Banner tone="warning" title="Square needs you to sign in again">
          <span className="flex flex-col gap-2">Levelstone now asks Square for permission to look up and add customers. Nothing else changes.
            {canWrite && <span className="flex"><SquareSignInAgain id={s.connection.id} name={s.connection.name} /></span>}</span>
        </Banner>
      )}
      {s.on && s.connection.error && <Banner tone="danger" title="Square didn’t answer the last time. It tries again every 15 minutes." />}
      {s.on && !s.connection.needs_sign_in && (
        <p>{s.linked} of {s.members} {s.members === 1 ? "member is" : "members are"} on Square{s.members > s.linked ? " (the rest within 15 minutes)" : ""}. {s.with_phone} {s.with_phone === 1 ? "has" : "have"} a mobile number.</p>
      )}
      {s.on && (
        <details className="rounded-md bg-surface p-3">
          <summary className="cursor-pointer font-medium">At the register</summary>
          <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5">
            <li>On the sale, tap <strong>Add customer</strong> and type their mobile number (or name). Their note shows “Rewards: 6 of 9 punches”, and the group <strong>Rewards: treat ready</strong> when a treat is waiting.</li>
            <li>Finish the sale as normal: it adds a punch on its own, within 15 minutes.</li>
            <li>A free treat ready? Add a discount named <strong>Rewards</strong> to the sale. A birthday treat? A discount named <strong>Birthday</strong>. Make those two discounts once, in Square’s Items → Discounts.</li>
            <li>Someone new? Add them to the sale with their mobile number. {s.auto_join ? "They join the club with that sale." : "Once they join the club with the same number or email, their sales count (or switch on signing them up above)."}</li>
          </ol>
        </details>
      )}
    </div>
  );
}
