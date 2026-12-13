"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Field, Input, buttonStyles } from "@/components/ui";
import { confirmTwoStepAction, renewCodesAction, startTwoStepAction, stopTwoStepAction, type TwoStepState } from "@/app/(auth)/actions";

const err = (s: TwoStepState, f: string) => (s.field === f ? s.error : undefined);
const other = (s: TwoStepState) => (s.error && s.field !== "password" && s.field !== "code" ? <Banner tone="danger" title={s.error} /> : null);

const CodeField = ({ state, help }: { state: TwoStepState; help?: string }) => (
  <Field label="Code from the app" required error={err(state, "code")} help={help}>
    <Input name="code" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} required maxLength={20} className="num" />
  </Field>
);
const PasswordField = ({ state }: { state: TwoStepState }) => (
  <Field label="Your password" required error={err(state, "password")}><Input name="password" type="password" autoComplete="current-password" required /></Field>
);

/** ten codes, this once: to print, save in a password manager, or download */
function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const file = `Levelstone backup codes. Each works once.\n\n${codes.join("\n")}\n`;
  return (
    <div className="flex flex-col gap-4">
      <Banner tone="warning" title="Save these backup codes now">They’re shown only this once. If you lose your phone, each one signs you in one time. Keep them somewhere that isn’t your phone.</Banner>
      <ul aria-label="Backup codes" className="num grid grid-cols-1 gap-1 rounded-md bg-surface p-4 text-sm sm:grid-cols-2">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <a className={buttonStyles({ variant: "secondary" })} download="levelstone-backup-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(file)}`}>Download</a>
        <Button type="button" onClick={onDone}>I’ve saved them</Button>
      </div>
    </div>
  );
}

function TurnOn({ onDone }: { onDone: () => void }) {
  const [start, begin, starting] = React.useActionState(startTwoStepAction, {});
  const [confirm, finish, confirming] = React.useActionState(confirmTwoStepAction, {});
  if (confirm.codes) return <BackupCodes codes={confirm.codes} onDone={onDone} />;
  if (!start.setup) {
    return (
      <form action={begin} className="flex max-w-lg flex-col gap-4" noValidate>
        <p className="text-sm text-muted">Signing in then takes your password and a code from an app on your phone, so a stolen password isn’t enough. Any authenticator app works: Google Authenticator, Microsoft Authenticator, 1Password, or Passwords on an iPhone.</p>
        {other(start)}
        <div className="max-w-sm"><PasswordField state={start} /></div>
        <div><Button type="submit" variant="secondary" loading={starting}>Set it up</Button></div>
      </form>
    );
  }
  const { secret, path, size } = start.setup;
  return (
    <form action={finish} className="flex flex-col gap-4" noValidate>
      {other(confirm)}
      <ol className="flex list-decimal flex-col gap-4 pl-5 text-sm">
        <li>
          In your authenticator app, add an account and scan this:
          <svg role="img" aria-label="QR code to scan with your authenticator app" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="mt-2 size-52 rounded-md border border-border">
            <rect width={size} height={size} fill="white" /><path d={path} fill="black" />
          </svg>
          <span className="mt-2 block text-muted">Can’t scan, or on that phone now? Choose “enter a key” in the app and type this key:</span>
          <code aria-label="Key" className="num mt-1 block rounded bg-surface p-2">{secret.match(/.{4}/g)!.join(" ")}</code>
        </li>
        <li>
          Type the six digits the app shows.
          <div className="mt-2 max-w-sm"><CodeField state={confirm} /></div>
        </li>
      </ol>
      <div><Button type="submit" loading={confirming}>Turn it on</Button></div>
    </form>
  );
}

function Manage({ backupLeft, onDone }: { backupLeft: number; onDone: () => void }) {
  const [open, setOpen] = React.useState<"codes" | "off" | null>(null);
  const [renew, newCodes, renewing] = React.useActionState(renewCodesAction, {});
  const [stop, turnOff, stopping] = React.useActionState(stopTwoStepAction, {});
  const [seen, setSeen] = React.useState<string[] | null>(null);
  if (renew.codes && renew.codes !== seen) return <BackupCodes codes={renew.codes} onDone={() => { setSeen(renew.codes!); setOpen(null); onDone(); }} />;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm"><strong>On.</strong> <span className="text-muted">You have {backupLeft} backup {backupLeft === 1 ? "code" : "codes"} left.</span></p>
      {backupLeft <= 2 && <Banner tone="warning" title="You’re nearly out of backup codes">Make new ones, so a lost phone doesn’t lock you out.</Banner>}
      {open === null && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => setOpen("codes")}>New backup codes</Button>
          <Button type="button" variant="ghost" onClick={() => setOpen("off")}>Turn it off</Button>
        </div>
      )}
      {open === "codes" && (
        <form action={newCodes} aria-label="New backup codes" className="flex max-w-sm flex-col gap-4" noValidate>
          {other(renew)}
          <CodeField state={renew} help="The backup codes you have now will stop working." />
          <div className="flex gap-2"><Button type="submit" loading={renewing}>Make new codes</Button><Button type="button" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button></div>
        </form>
      )}
      {open === "off" && (
        <form action={turnOff} aria-label="Turn off two-step sign-in" className="flex max-w-sm flex-col gap-4" noValidate>
          {other(stop)}
          <PasswordField state={stop} />
          <CodeField state={stop} help="Or one of your backup codes." />
          <div className="flex gap-2"><Button type="submit" variant="danger" loading={stopping}>Turn it off</Button><Button type="button" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button></div>
        </form>
      )}
    </div>
  );
}

export function TwoStepCard({ on, backupLeft, available }: { on: boolean; backupLeft: number; available: boolean }) {
  const router = useRouter();
  if (!available && !on) return <p className="text-sm text-muted">This needs the server’s encryption key (DATA_ENCRYPTION_KEY). Whoever runs the server can set it: see Settings, Server setup.</p>;
  return on ? <Manage backupLeft={backupLeft} onDone={() => router.refresh()} /> : <TurnOn onDone={() => router.refresh()} />;
}
