"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Send, UserPlus } from "lucide-react";
import { Banner, Button, Card, Field, Input, Select, Table, TBody, Td, Th, THead, Tr, useToast } from "@/components/ui";
import type { Role } from "@/lib/auth/permissions";
import { cancelInviteAction, changeRoleAction, inviteAction, removeMemberAction, resendInviteAction } from "@/lib/actions/members";

type RoleOpt = { value: string; label: string; help: string };

export function InviteForm({ roles }: { roles: RoleOpt[] }) {
  const router = useRouter();
  const toast = useToast();
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState("standard");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  return (
    <Card title="Invite someone">
      <form
        aria-label="Invite someone"
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            const r = await inviteAction({ email, role });
            if (!r.ok) { setError(r); return; }
            toast({ tone: "success", title: `Invitation sent to ${email.trim().toLowerCase()}` });
            setEmail("");
            router.refresh();
          });
        }}
      >
        {error && error.field !== "email" && <Banner tone="danger" title="Not sent">{error.message}</Banner>}
        <div className="flex flex-wrap items-start gap-3">
          <Field label="Email" error={error?.field === "email" ? error.message : undefined} className="min-w-64 flex-1">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="off" placeholder="bookkeeper@example.com" />
          </Field>
          <Field label="Role" help={roles.find((r) => r.value === role)?.help} className="min-w-64 flex-1">
            <Select value={role} onChange={(e) => setRole(e.target.value)}>
              {roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </Select>
          </Field>
        </div>
        <div><Button type="submit" loading={pending}><UserPlus aria-hidden className="size-4" />Send invitation</Button></div>
        <p className="text-xs text-muted">They’ll get an email with a link that works for 7 days. They sign in, or create a free account, with that address.</p>
      </form>
    </Card>
  );
}

type MemberRow = { id: string; email: string; role: Role; you: boolean; since: string };

export function MemberList({ members, roles, manage }: { members: MemberRow[]; roles: RoleOpt[]; manage: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = React.useTransition();
  const run = (f: () => Promise<{ ok: boolean; message?: string }>, done: string) => start(async () => {
    const r = await f();
    toast(r.ok ? { tone: "success", title: done } : { tone: "danger", title: r.message ?? "That didn’t work" });
    router.refresh();
  });
  const label = (r: string) => roles.find((x) => x.value === r)?.label ?? r;
  return (
    <section aria-labelledby="people-h" className="flex flex-col gap-2">
      <h2 id="people-h" className="text-sm font-semibold">People with access</h2>
      <div className="overflow-x-auto rounded-lg border border-border bg-bg">
        <Table>
          <caption className="sr-only">People with access</caption>
          <THead><tr><Th>Email</Th><Th>Role</Th><Th className="hidden sm:table-cell">Since</Th>{manage && <Th><span className="sr-only">Actions</span></Th>}</tr></THead>
          <TBody>
            {members.map((m) => (
              <Tr key={m.id}>
                <Td className="wrap-anywhere">{m.email}{m.you && <span className="text-muted"> (you)</span>}</Td>
                <Td>
                  {manage ? (
                    <Select aria-label={`Role for ${m.email}`} value={m.role} disabled={pending}
                      onChange={(e) => {
                        const next = e.target.value as Role;
                        if (m.you && m.role === "admin" && next !== "admin" && !confirm("Change your own role? You won't be able to manage users or settings any more.")) { e.target.value = m.role; return; }
                        run(() => changeRoleAction(m.id, next), `${m.email} is now ${label(next)}`);
                      }}>
                      {roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </Select>
                  ) : label(m.role)}
                </Td>
                <Td className="hidden sm:table-cell num">{m.since}</Td>
                {manage && (
                  <Td className="text-right">
                    <Button variant="ghost" size="sm" disabled={pending} aria-label={`Remove ${m.email}`}
                      onClick={() => { if (confirm(m.you ? "Remove yourself? You'll lose access to these books." : `Remove ${m.email}? They'll lose access right away.`)) run(() => removeMemberAction(m.id), `${m.email} removed`); }}>
                      Remove
                    </Button>
                  </Td>
                )}
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
    </section>
  );
}

type InviteRow = { id: string; email: string; roleLabel: string; sent: string; expired: boolean };

export function PendingInvites({ invites }: { invites: InviteRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = React.useTransition();
  const run = (f: () => Promise<{ ok: boolean; message?: string }>, done: string) => start(async () => {
    const r = await f();
    toast(r.ok ? { tone: "success", title: done } : { tone: "danger", title: r.message ?? "That didn’t work" });
    router.refresh();
  });
  return (
    <section aria-labelledby="pending-h" className="flex flex-col gap-2">
      <h2 id="pending-h" className="text-sm font-semibold">Invitations not accepted yet</h2>
      <div className="overflow-x-auto rounded-lg border border-border bg-bg">
        <Table>
          <caption className="sr-only">Invitations not accepted yet</caption>
          <THead><tr><Th>Email</Th><Th>Role</Th><Th>Sent</Th><Th><span className="sr-only">Actions</span></Th></tr></THead>
          <TBody>
            {invites.map((i) => (
              <Tr key={i.id}>
                <Td className="wrap-anywhere">{i.email}</Td>
                <Td>{i.roleLabel}</Td>
                <Td className="num">{i.sent}{i.expired && <span className="block text-xs text-danger">Expired</span>}</Td>
                <Td className="whitespace-nowrap text-right">
                  <Button variant="ghost" size="sm" disabled={pending} aria-label={`Send ${i.email} a new link`} onClick={() => run(() => resendInviteAction(i.id), `New link sent to ${i.email}`)}><Send aria-hidden className="size-4" />Resend</Button>
                  <Button variant="ghost" size="sm" disabled={pending} aria-label={`Cancel the invitation to ${i.email}`} onClick={() => run(() => cancelInviteAction(i.id), `Invitation to ${i.email} cancelled`)}>Cancel</Button>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
    </section>
  );
}
