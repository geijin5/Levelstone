"use client";
import * as React from "react";
import { Star } from "lucide-react";
import { Banner, Button, Field, Input, Textarea, cn } from "@/components/ui";
import type { PublicFeedback } from "@/lib/services/feedback";
import { submitFeedbackAction } from "./actions";

/** a random id kept on this phone, so a vote counts once per phone per poll */
function voterId(): string {
  const k = "levelstone-voter";
  let v = localStorage.getItem(k);
  if (!v || !/^[A-Za-z0-9_-]{16,64}$/.test(v)) {
    const b = crypto.getRandomValues(new Uint8Array(18));
    v = btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    localStorage.setItem(k, v);
  }
  return v;
}

export function FeedbackForm({ token, poll }: { token: string; poll: PublicFeedback["poll"] }) {
  const [choice, setChoice] = React.useState<string>("");
  const [idea, setIdea] = React.useState("");
  const [rating, setRating] = React.useState(0);
  const [comment, setComment] = React.useState("");
  const [name, setName] = React.useState("");
  const [contact, setContact] = React.useState("");
  const [website, setWebsite] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [done, setDone] = React.useState<{ voted: boolean; already: boolean; feedback: boolean } | null>(null);

  if (done) {
    return (
      <div role="status" className="flex flex-col gap-2 text-center">
        <h2 className="text-lg font-semibold">Thank you!</h2>
        <p className="text-sm text-muted">
          {done.voted ? "Your vote is in. " : done.already ? "You’d already voted in this poll, so we kept your first vote. " : ""}
          {done.feedback ? "We read every comment." : ""}
        </p>
      </div>
    );
  }

  return (
    <form className="flex flex-col gap-6" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true); setError("");
      const r = await submitFeedbackAction({
        token, voter: voterId(), optionId: choice && choice !== "idea" ? choice : null, idea: choice === "idea" ? idea : null,
        rating: rating || null, comment, name, contact, website,
      });
      setBusy(false);
      if (!r.ok) return setError(r.message);
      setDone(r.data!);
    }}>
      {poll && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-base font-semibold">{poll.question}</legend>
          {poll.options.map((o) => (
            <label key={o.id} className={cn("flex cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-3 text-base", choice === o.id && "border-accent bg-accent-subtle")}>
              <input type="radio" name="flavor" value={o.id} checked={choice === o.id} onChange={() => setChoice(o.id)} className="size-4 accent-[var(--color-accent)]" />
              {o.label}
            </label>
          ))}
          {poll.allow_ideas && (
            <label className={cn("flex cursor-pointer flex-col gap-2 rounded-md border border-border px-3 py-3 text-base", choice === "idea" && "border-accent bg-accent-subtle")}>
              <span className="flex items-center gap-3"><input type="radio" name="flavor" value="idea" checked={choice === "idea"} onChange={() => setChoice("idea")} className="size-4 accent-[var(--color-accent)]" />Something else</span>
              {choice === "idea" && <Input aria-label="Your flavor idea" value={idea} maxLength={60} onChange={(e) => setIdea(e.target.value)} placeholder="Your flavor idea" autoFocus />}
            </label>
          )}
        </fieldset>
      )}
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-base font-semibold">How was your visit?</legend>
        <div className="flex gap-1" role="radiogroup" aria-label="Rating out of 5">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} ${n === 1 ? "star" : "stars"}`} onClick={() => setRating(rating === n ? 0 : n)}
              className="rounded-md p-1 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none">
              <Star aria-hidden className={cn("size-9", n <= rating ? "fill-[var(--color-warning-fill)] text-warning" : "text-muted")} />
            </button>
          ))}
        </div>
        <Field label="Anything to tell us? (optional)">
          <Textarea value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} rows={3} className="text-base" />
        </Field>
        {comment.trim() && <>
          <Field label="Your name (optional)"><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
          <Field label="Email or phone, if you’d like a reply (optional)"><Input value={contact} maxLength={120} onChange={(e) => setContact(e.target.value)} autoComplete="email" /></Field>
        </>}
      </fieldset>
      {/* people don't see this; bots fill it in */}
      <div aria-hidden className="absolute -left-[9999px] h-0 overflow-hidden"><label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label></div>
      {error && <Banner tone="danger" title={error} />}
      <Button type="submit" className="h-12 text-base" loading={busy} disabled={!choice && !rating && !comment.trim() || (choice === "idea" && !idea.trim())}>Send</Button>
    </form>
  );
}
