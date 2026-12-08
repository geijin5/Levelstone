"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Circle, CircleDashed, Copy, Mail } from "lucide-react";
import { Banner, Button, Card, cn, useToast } from "@/components/ui";
import type { Step, StepState } from "@/lib/services/server-setup";
import { testEmailAction, tickAction } from "./actions";

const STATE: Record<StepState, { icon: typeof Circle; label: string; cls: string }> = {
  done: { icon: CheckCircle2, label: "Done", cls: "text-success" },
  todo: { icon: Circle, label: "To do", cls: "text-muted" },
  warning: { icon: AlertTriangle, label: "Check this", cls: "text-warning" },
  optional: { icon: CircleDashed, label: "Optional", cls: "text-muted" },
};

function Command({ code }: { code: string }) {
  const toast = useToast();
  return (
    <div className="flex items-start gap-2 rounded-md bg-surface px-3 py-2">
      <code className="flex-1 font-mono text-xs break-all whitespace-pre-wrap">{code}</code>
      <button type="button" aria-label="Copy command" className="text-muted hover:text-fg"
        onClick={async () => { await navigator.clipboard.writeText(code); toast({ tone: "success", title: "Copied" }); }}>
        <Copy aria-hidden className="size-4" />
      </button>
    </div>
  );
}

function StepRow({ step, n }: { step: Step; n: number }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(step.state !== "done" && step.state !== "optional");
  const s = STATE[step.state];
  const Icon = s.icon;
  const run = (f: () => Promise<{ ok: boolean; message?: string }>) => start(async () => {
    setError(null);
    const r = await f();
    if (!r.ok) setError(r.message ?? "That didn’t work.");
    else if (r.message) toast({ tone: "success", title: r.message });
    router.refresh();
  });
  return (
    <li className="border-b border-border py-4 last:border-b-0" data-step={step.key} data-state={step.state}>
      <div className="flex items-start gap-3">
        <Icon aria-hidden className={cn("mt-0.5 size-5 shrink-0", s.cls)} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2">
            <h3 className="font-semibold">{step.required ? `${n}. ` : ""}{step.title}</h3>
            <span className={cn("text-xs", s.cls)}>{s.label}</span>
          </div>
          <p className="mt-0.5 text-sm text-muted">{step.found}</p>
          {error && <Banner tone="danger" title="That didn’t work" className="mt-2">{error}</Banner>}
          {open && (
            <div className="mt-3 flex flex-col gap-2 text-sm">
              {step.how.map((h, i) => h.code ? <Command key={i} code={h.code} /> : <p key={i}>{h.text}</p>)}
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {step.action === "test_email" && (
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(testEmailAction)}><Mail aria-hidden className="size-4" />Send a test email</Button>
            )}
            {step.tick && step.state !== "done" && (
              <Button size="sm" disabled={pending} onClick={() => run(() => tickAction(step.tick!, true))}>I’ve done this</Button>
            )}
            {step.tick && step.state === "done" && (
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => tickAction(step.tick!, false))}>Undo</Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? "Hide steps" : "How"}</Button>
          </div>
        </div>
      </div>
    </li>
  );
}

export function ServerSteps({ steps, done, total, dismissed }: { steps: Step[]; done: number; total: number; dismissed: boolean }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const required = steps.filter((s) => s.required), optional = steps.filter((s) => !s.required);
  return (
    <div className="flex flex-col gap-6">
      {done === total
        ? <Banner tone="success" title="Your server is set up">Everything needed is done. The daily job and backups are checked each time you open this page.</Banner>
        : <Banner tone="info" title={`${done} of ${total} done`}>Changes to the server’s settings file take effect after <code>docker compose up -d</code>. Then reload this page.</Banner>}
      <Card title="Needed" action={
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => { await tickAction("dismissed", !dismissed); router.refresh(); })}>
          {dismissed ? "Show on Home again" : "Hide from Home"}
        </Button>
      }>
        <ol>{required.map((s, i) => <StepRow key={s.key} step={s} n={i + 1} />)}</ol>
      </Card>
      <Card title="Optional">
        <ul>{optional.map((s, i) => <StepRow key={s.key} step={s} n={i + 1} />)}</ul>
      </Card>
    </div>
  );
}
