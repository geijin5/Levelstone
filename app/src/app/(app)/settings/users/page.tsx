import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listMembers, ROLE_INFO, INVITE_ROLES } from "@/lib/services/members";
import { Card, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { InviteForm, MemberList, PendingInvites } from "./users-form";

export const metadata: Metadata = { title: "Users" };

async function Body() {
  const { db, company, user } = await appContext();
  const manage = can(company.role, "manage_members");
  const { members, invites } = await listMembers(db, company.id, user.id);
  const roles = INVITE_ROLES.map((r) => ({ value: r, label: ROLE_INFO[r].label, help: ROLE_INFO[r].help }));
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      {manage && <InviteForm roles={roles} />}
      <MemberList members={members.map((m) => ({ ...m, since: formatDate(m.created_at.slice(0, 10)) }))} roles={roles} manage={manage} />
      {manage && invites.length > 0 && <PendingInvites invites={invites.map((i) => ({ ...i, roleLabel: ROLE_INFO[i.role].label, sent: formatDate(i.created_at.slice(0, 10)) }))} />}
      <Card title="What each role can do">
        <dl className="grid gap-3 text-sm sm:grid-cols-[10rem_1fr]">
          {roles.map((r) => (
            <div key={r.value} className="contents">
              <dt className="font-semibold">{r.label}</dt>
              <dd className="text-muted">{r.help}</dd>
            </div>
          ))}
        </dl>
        {!manage && <p className="mt-3 text-xs text-muted">Only an admin can invite people or change roles.</p>}
      </Card>
    </div>
  );
}

export default function UsersPage() {
  return (
    <>
      <PageHeader title="Users" description="Who can open these books, and what each person can do" />
      <PageBody><Suspense fallback={<TableSkeleton rows={4} />}><Body /></Suspense></PageBody>
    </>
  );
}
