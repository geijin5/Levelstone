"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Field, Input, Textarea } from "@/components/ui";
import { answerQuoteAction } from "./actions";

/** accept or decline: the customer types their name, so the business knows who answered */
export function Answer({ token, business, again }: { token: string; business: string; again: boolean }) {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const send = (answer: "accepted" | "declined") => {
    setError(null);
    if (!name.trim()) return setError("Type your name first");
    start(async () => {
      const r = await answerQuoteAction(token, answer, name, note);
      if (!r.ok) return setError(r.message ?? "That didn’t go through.");
      router.refresh();
    });
  };
  return (
    <form className="flex flex-col gap-3 rounded-md border border-border p-4 print:hidden" aria-label="Your answer" onSubmit={(e) => { e.preventDefault(); send("accepted"); }}>
      <p className="text-sm">{again ? `The quote changed since you accepted it. Let ${business} know it still works for you.` : `Let ${business} know whether to go ahead.`}</p>
      {error && <Banner tone="danger" title="Not sent">{error}</Banner>}
      <Field label="Your name" required><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" /></Field>
      <Field label="A note (optional)" help="Anything to change or ask about"><Textarea rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending}>Accept the quote</Button>
        <Button type="button" variant="secondary" onClick={() => send("declined")} disabled={pending}>Decline</Button>
      </div>
    </form>
  );
}
