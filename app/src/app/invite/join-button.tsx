"use client";
import * as React from "react";
import { Banner, Button } from "@/components/ui";
import { acceptInviteAction } from "@/lib/actions/members";

/** accepts an invitation and opens the company */
export function JoinButton({ id, company }: { id: string; company: string }) {
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  return (
    <div className="flex flex-col gap-3">
      {error && <Banner tone="danger" title="Couldn’t join">{error}</Banner>}
      <div>
        <Button loading={pending} onClick={() => start(async () => {
          const r = await acceptInviteAction(id);
          if (r && !r.ok) setError(r.message);
        })}>Join {company}</Button>
      </div>
    </div>
  );
}
