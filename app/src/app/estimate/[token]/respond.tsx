"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Field, Input } from "@/components/ui";
import { respondAction } from "./actions";

/** Accept or decline: the customer types their name, so the business knows who answered */
export function Respond({ token, company }: { token: string; company: string }) {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  function send(answer: "accepted" | "rejected") {
    setError(null);
    if (!name.trim()) return setError("Type your name first");
    start(async () => {
      const r = await respondAction(token, answer, name);
      if (!r.ok) return setError(r.message ?? "That didn’t go through.");
      router.refresh();
    });
  }
  return (
    <form className="flex flex-col gap-3 rounded-md border border-border p-4" onSubmit={(e) => { e.preventDefault(); send("accepted"); }}>
      <p className="text-sm">Let {company} know whether to go ahead.</p>
      {error && <Banner tone="danger" title="Not sent">{error}</Banner>}
      <Field label="Your name" required>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending}>Accept estimate</Button>
        <Button type="button" variant="secondary" onClick={() => send("rejected")} disabled={pending}>Decline</Button>
      </div>
    </form>
  );
}
