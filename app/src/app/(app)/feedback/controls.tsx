"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, Plus, X } from "lucide-react";
import { Button, Checkbox, Field, Input, useToast } from "@/components/ui";
import { closePollAction, markReadAction, newLinkAction, openPollAction, setEnabledAction, turnOnAction } from "./actions";

function useAct() {
  const router = useRouter();
  const toast = useToast();
  return async (p: Promise<{ ok: boolean; message?: string }>, done?: string) => {
    const r = await p;
    if (!r.ok) { toast({ tone: "danger", title: (r as { message: string }).message }); return false; }
    if (done) toast({ tone: "success", title: done });
    router.refresh();
    return true;
  };
}

export function TurnOn() {
  const act = useAct();
  const [busy, setBusy] = React.useState(false);
  return <Button loading={busy} onClick={async () => { setBusy(true); await act(turnOnAction(), "Feedback is on"); setBusy(false); }}>Turn on feedback</Button>;
}

export function PageControls({ pageId, url, enabled, canWrite }: { pageId: string; url: string; enabled: boolean; canWrite: boolean }) {
  const act = useAct();
  const toast = useToast();
  return (
    <div className="flex flex-wrap justify-center gap-1">
      <Button size="sm" variant="ghost" onClick={async () => { await navigator.clipboard.writeText(url); toast({ tone: "success", title: "Link copied" }); }}><Copy aria-hidden className="size-4" />Copy link</Button>
      {canWrite && <Button size="sm" variant="ghost" onClick={() => void act(setEnabledAction(pageId, !enabled), enabled ? "Paused" : "Turned on")}>{enabled ? "Pause" : "Turn on"}</Button>}
      {canWrite && <Button size="sm" variant="ghost" onClick={async () => { if (confirm("Make a new link? The QR codes you've printed will stop working.")) await act(newLinkAction(pageId), "New link made: print the new QR code"); }}>New link</Button>}
    </div>
  );
}

export function PollForm() {
  const act = useAct();
  const [question, setQuestion] = React.useState("Which flavor should we make next week?");
  const [options, setOptions] = React.useState(["", "", ""]);
  const [ideas, setIdeas] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  return (
    <form className="flex flex-col gap-3" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      if (await act(openPollAction({ question, options, allowIdeas: ideas }), "Poll open: customers see it when they scan")) setOptions(["", "", ""]);
      setBusy(false);
    }}>
      <p className="text-sm text-muted">Start a poll and it shows on every shop’s feedback page until you close it.</p>
      <Field label="Question"><Input value={question} maxLength={120} onChange={(e) => setQuestion(e.target.value)} /></Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-xs text-muted">Flavors to choose from</legend>
        {options.map((o, i) => (
          <div key={i} className="flex gap-1">
            <Input aria-label={`Flavor ${i + 1}`} value={o} maxLength={60} onChange={(e) => setOptions(options.map((x, k) => (k === i ? e.target.value : x)))} placeholder={["Lavender honey", "Peach cobbler", "Cookie butter"][i] ?? ""} />
            {options.length > 2 && <Button type="button" variant="ghost" size="sm" aria-label={`Remove flavor ${i + 1}`} onClick={() => setOptions(options.filter((_, k) => k !== i))}><X aria-hidden className="size-4" /></Button>}
          </div>
        ))}
        {options.length < 12 && <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => setOptions([...options, ""])}><Plus aria-hidden className="size-4" />Another flavor</Button>}
      </fieldset>
      <Checkbox checked={ideas} onCheckedChange={(v) => setIdeas(v === true)} label="Let customers suggest their own flavor" />
      <Button type="submit" className="self-start" loading={busy} disabled={options.filter((o) => o.trim()).length < 2}>Open the poll</Button>
    </form>
  );
}

export function ClosePoll({ pollId }: { pollId: string }) {
  const act = useAct();
  return <Button size="sm" variant="secondary" className="self-start" onClick={() => void act(closePollAction(pollId), "Poll closed")}>Close the poll</Button>;
}

export function MarkRead({ ids, label }: { ids: string[] | "all"; label: string }) {
  const act = useAct();
  return <Button size="sm" variant="ghost" onClick={() => void act(markReadAction(ids))}>{label}</Button>;
}
