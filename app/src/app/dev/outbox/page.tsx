import type { Metadata } from "next";
import { Suspense } from "react";
import fs from "node:fs";
import path from "node:path";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { outboxDir, outboxEnabled } from "@/lib/email/transport";

export const metadata: Metadata = { title: "Dev outbox" };

type Msg = { id: string; at: string; to: string; fromName?: string; subject: string; text: string; links: string[]; attachments?: { name: string }[] };

/** Local development only: the emails the app would have sent. 404 in production. */
async function Messages() {
  await connection();
  if (process.env.NODE_ENV === "production" || !outboxEnabled()) notFound();
  const dir = outboxDir();
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort().reverse().slice(0, 30) : [];
  const msgs = files.map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Msg);
  if (!msgs.length) return <p className="text-sm text-muted">Nothing sent yet.</p>;
  return (
    <ol className="flex flex-col gap-4">
      {msgs.map((m) => (
        <li key={m.id} className="rounded-lg border border-border bg-bg p-4">
          <p className="text-xs text-muted">{new Date(m.at).toLocaleString()} · {m.fromName ? <>from {m.fromName} · </> : null}to {m.to}</p>
          <p className="font-semibold">{m.subject}</p>
          {m.links.map((l) => <p key={l} className="mt-1 text-sm break-all"><a className="text-accent hover:underline" href={l}>{l}</a></p>)}
          {m.attachments?.length ? <p className="mt-1 text-xs text-muted">Attached: {m.attachments.map((x) => x.name).join(", ")}</p> : null}
          <details className="mt-2 text-sm"><summary className="cursor-pointer text-muted">Full text</summary><pre className="mt-2 whitespace-pre-wrap">{m.text}</pre></details>
        </li>
      ))}
    </ol>
  );
}

export default function OutboxPage() {
  return (
    <main id="main" className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="text-xl font-semibold">Dev outbox</h1>
      <p className="mt-1 mb-6 text-sm text-muted">Email isn&rsquo;t sent while running locally without a Postmark token. Newest first.</p>
      <Suspense fallback={<p className="text-sm text-muted">Loading</p>}><Messages /></Suspense>
    </main>
  );
}
