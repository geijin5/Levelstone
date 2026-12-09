"use client";
import * as React from "react";
import { Banner, Button, DatePicker, Dialog, DialogContent, Field, Select } from "@/components/ui";
import { startSquareAction } from "./actions";
import type { BookAccount } from "./connect-bank";

const minus = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

/**
 * Connect Square: choose where its money goes and from when, then sign in on Square's own page.
 * Square sends the person back to /api/square/callback, which finishes the connection.
 */
export function ConnectSquare({ accounts, today, variant = "secondary" }: { accounts: BookAccount[]; today: string; variant?: "primary" | "secondary" }) {
  const [open, setOpen] = React.useState(false);
  const [start, setStart] = React.useState<string | null>(minus(today, 30));
  const [target, setTarget] = React.useState("new");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const banks = accounts.filter((a) => a.type === "bank");

  const go = async () => {
    if (!start) { setError({ message: "Choose a start date", field: "startDate" }); return; }
    setBusy(true);
    setError(null);
    const r = await startSquareAction({ startDate: start, target });
    // on success the action sends the browser to Square, so we only get here on a problem
    setBusy(false);
    if (r && !r.ok) setError({ message: r.message, field: r.field });
  };

  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>Connect Square</Button>
      {open && (
        <Dialog open onOpenChange={(o) => !o && !busy && setOpen(false)}>
          <DialogContent
            title="Connect your Square account"
            description="You sign in on Square’s own page and allow read-only access. Levelstone never sees your Square password and can’t move money."
            footer={<><Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button><Button onClick={go} loading={busy}>Continue to Square</Button></>}
          >
            <div className="flex flex-col gap-4">
              {error && !error.field && <Banner tone="danger" title="Not connected yet">{error.message}</Banner>}
              <p className="text-sm">
                Card sales, Square’s fees, refunds and payouts come into Banking to review. Payouts are moves to your bank account: match them to the deposit there, so nothing counts twice.
              </p>
              <Field label="Where Square’s money goes in your books" error={error?.field === "target" ? error.message : undefined}>
                <Select value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="new">New bank account: Square</option>
                  {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </Field>
              <Field label="Bring in Square activity from" help="Square sales you’ve already entered by hand? Start after them, so they aren’t brought in twice." error={error?.field === "startDate" ? error.message : undefined}>
                <DatePicker value={start as never} onChange={(v) => setStart(v)} />
              </Field>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/** a Square connection that needs signing in again goes back through Square's page */
export function SquareSignInAgain({ id, name }: { id: string; name: string }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <>
      <Button size="sm" loading={busy} aria-label={`Sign in to ${name} again`} onClick={async () => {
        setBusy(true);
        const r = await startSquareAction({ connectionId: id });
        setBusy(false);
        if (r && !r.ok) setError(r.message);
      }}>Sign in again</Button>
      {error && <p className="w-full text-sm text-danger">{error}</p>}
    </>
  );
}
