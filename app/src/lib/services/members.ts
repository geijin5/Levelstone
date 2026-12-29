import "server-only";
import { z } from "zod";
import { APP_NAME, BRAND_COLORS } from "@/lib/brand";
import type { Queryable } from "@/lib/db/core";
import type { Role } from "@/lib/auth/permissions";
import { hashToken, looksLikeToken, newToken } from "@/lib/auth/tokens";
import { getTransport, type Transport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { UserError } from "./lists";

/**
 * Users and roles: who can open these books and what they can do. An admin invites someone by
 * email with a role; the emailed link (7 days, single use) lets them join once they're signed in
 * with that address. Admins change roles and remove people; the books always keep one admin.
 *
 * Reads and admin changes go through the admin's own connection (RLS: admins only). Accepting
 * goes through the owner connection, because the person accepting isn't a member yet: it checks
 * the token or the verified email itself.
 */
export const INVITE_ROLES = ["admin", "standard", "accountant", "reports_only", "staff"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];
export const ROLE_INFO: Record<Role, { label: string; help: string }> = {
  admin: { label: "Admin", help: "Everything, including company settings, closing the books, and who has access" },
  standard: { label: "Standard", help: "Enter and change transactions, customers, vendors and products. No settings or users." },
  accountant: { label: "Accountant", help: "Like Standard, plus the audit log. For your bookkeeper or tax preparer." },
  reports_only: { label: "View only", help: "See everything and run reports. Can't change anything." },
  time_only: { label: "Time only", help: "Time entries only" },
  staff: { label: "Shop staff", help: "Checklists, scanning and counting stock, catering orders and customer feedback. No bank, sales, expenses or reports." },
};
const INVITE_DAYS = 7;

export type Member = { id: string; user_id: string; email: string; role: Role; created_at: string; you: boolean };
export type Invite = { id: string; email: string; role: Role; created_at: string; expires_at: string; expired: boolean; invited_by: string | null };

export async function listMembers(db: Queryable, companyId: string, userId: string): Promise<{ members: Member[]; invites: Invite[] }> {
  const members = (await db.query<Member>(`select *, false as you from company_member_list($1) order by role <> 'admin', lower(email)`, [companyId]))
    .rows.map((m) => ({ ...m, you: m.user_id === userId }));
  const invites = (await db.query<Invite>(
    `select i.id, i.email, i.role, i.created_at::text as created_at, i.expires_at::text as expires_at, i.expires_at < now() as expired, null as invited_by
       from invitations i where i.company_id = $1 and i.accepted_at is null order by i.created_at desc`,
    [companyId],
  )).rows;
  return { members, invites };
}

export const inviteInput = z.object({
  email: z.string().trim().toLowerCase().max(254).email("Enter a valid email address"),
  role: z.enum(INVITE_ROLES, { message: "Choose a role" }),
});

const escapeHtml = (x: string) => x.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

async function sendInviteEmail(db: Queryable, companyId: string, to: string, role: Role, token: string, from: string, opts: { appUrl: string; transport?: Transport; backoffMs?: number[] }) {
  const co = (await db.query<{ name: string }>(`select name from companies where id = $1`, [companyId])).rows[0];
  const url = `${opts.appUrl}/invite?token=${encodeURIComponent(token)}`;
  const subject = `${from} invited you to ${co.name} on ${APP_NAME}`;
  const what = ROLE_INFO[role];
  const text = [
    `${from} invited you to work on the books for ${co.name} as ${what.label}: ${what.help}`,
    `Accept the invitation (the link works for ${INVITE_DAYS} days):\n${url}`,
    `You'll sign in, or create a free account, with this email address (${to}).`,
    `If you weren't expecting this, you can ignore it.`,
  ].join("\n\n");
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink}">`
    + `<p>${escapeHtml(from)} invited you to work on the books for <strong>${escapeHtml(co.name)}</strong> as <strong>${what.label}</strong>: ${escapeHtml(what.help)}</p>`
    + `<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;border-radius:6px;background:${BRAND_COLORS.accent};color:${BRAND_COLORS.onAccent};text-decoration:none;font-weight:600">Accept the invitation</a></p>`
    + `<p style="color:${BRAND_COLORS.muted}">The link works for ${INVITE_DAYS} days. You'll sign in, or create a free account, with ${escapeHtml(to)}. If you weren't expecting this, you can ignore it.</p></div>`;
  const msg = await db.query<{ id: string }>(
    `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'invite', $2, $3, $4) returning id`,
    [companyId, [to], subject, `invite:${companyId}:${to}:${Date.now()}`],
  );
  const d = await deliverEach(opts.transport ?? getTransport(), [to], { subject, text, html, tag: "invite" }, opts.backoffMs);
  await recordDelivery(db, msg.rows[0].id, d);
  if (!d.delivered.length) throw new UserError("The invitation couldn't be emailed. Try again in a minute.");
}

/** admins only: invite someone (or send a fresh link to someone already invited) */
export async function inviteMember(
  db: Queryable, companyId: string, inviter: { id: string; email: string }, raw: z.input<typeof inviteInput>,
  opts: { appUrl: string; transport?: Transport; backoffMs?: number[] },
): Promise<void> {
  const { email, role } = inviteInput.parse(raw);
  const already = await db.query(`select 1 from company_member_list($1) where lower(email) = $2`, [companyId, email]);
  if (already.rows.length) throw new UserError("That person already has access. Change their role in the list instead.", "email");
  const token = newToken();
  // one live invitation per address: a new one replaces the old
  await db.query(`delete from invitations where company_id = $1 and email = $2 and accepted_at is null`, [companyId, email]);
  await db.query(
    `insert into invitations (company_id, email, role, token_hash, invited_by, expires_at) values ($1, $2, $3, $4, $5, now() + make_interval(days => $6))`,
    [companyId, email, role, hashToken(token), inviter.id, INVITE_DAYS],
  );
  await sendInviteEmail(db, companyId, email, role, token, inviter.email, opts);
}

/** admins only: a fresh link, same role */
export async function resendInvite(db: Queryable, companyId: string, inviter: { id: string; email: string }, inviteId: string, opts: { appUrl: string; transport?: Transport; backoffMs?: number[] }) {
  const i = (await db.query<{ email: string; role: InviteRole }>(`select email, role from invitations where id = $1 and company_id = $2 and accepted_at is null`, [inviteId, companyId])).rows[0];
  if (!i) throw new UserError("That invitation was already accepted or cancelled.");
  await inviteMember(db, companyId, inviter, i, opts);
}

export async function cancelInvite(db: Queryable, companyId: string, inviteId: string) {
  const r = await db.query(`delete from invitations where id = $1 and company_id = $2 and accepted_at is null returning id`, [inviteId, companyId]);
  // (a non-admin sees no invitations, so this reads the same as one already gone)
  if (!r.rows.length) throw new UserError("That invitation was already accepted or cancelled.");
}

async function adminsLeft(db: Queryable, companyId: string, without: string): Promise<number> {
  return (await db.query<{ n: number }>(`select count(*)::int as n from company_members where company_id = $1 and status = 'active' and role = 'admin' and id <> $2`, [companyId, without])).rows[0].n;
}

/** admins only. The books always keep at least one admin. */
export async function changeRole(db: Queryable, companyId: string, memberId: string, role: Role) {
  if (!INVITE_ROLES.includes(role as InviteRole)) throw new UserError("Choose a role");
  const m = (await db.query<{ role: Role }>(`select role from company_members where id = $1 and company_id = $2 and status = 'active'`, [memberId, companyId])).rows[0];
  if (!m) throw new UserError("That person no longer has access.");
  if (m.role === "admin" && role !== "admin" && (await adminsLeft(db, companyId, memberId)) === 0) throw new UserError("Someone has to be an admin. Make another person an admin first.");
  const r = await db.query(`update company_members set role = $3, updated_at = now() where id = $1 and company_id = $2 returning id`, [memberId, companyId, role]);
  if (!r.rows.length) throw new UserError("Only an admin can change roles.");
}

export async function removeMember(db: Queryable, companyId: string, memberId: string) {
  const m = (await db.query<{ role: Role }>(`select role from company_members where id = $1 and company_id = $2 and status = 'active'`, [memberId, companyId])).rows[0];
  if (!m) throw new UserError("That person no longer has access.");
  if (m.role === "admin" && (await adminsLeft(db, companyId, memberId)) === 0) throw new UserError("Someone has to be an admin. Make another person an admin first.");
  const r = await db.query(`update company_members set status = 'removed', updated_at = now() where id = $1 and company_id = $2 returning id`, [memberId, companyId]);
  if (!r.rows.length) throw new UserError("Only an admin can remove people.");
}

// ---------------------------------------------------------------------------------------------
// the invited person's side (owner connection)
// ---------------------------------------------------------------------------------------------

export type InviteView = { id: string; company_id: string; company: string; email: string; role: Role; invited_by: string | null; expired: boolean; accepted: boolean };

const VIEW = `select i.id, i.company_id, c.name as company, i.email, i.role, u.email as invited_by, i.expires_at < now() as expired, i.accepted_at is not null as accepted
                from invitations i join companies c on c.id = i.company_id left join app_auth.users u on u.id = i.invited_by`;

export async function inviteByToken(base: Queryable, token: string): Promise<InviteView | null> {
  if (!looksLikeToken(token)) return null;
  return (await base.query<InviteView>(`${VIEW} where i.token_hash = $1`, [hashToken(token)])).rows[0] ?? null;
}

/** open invitations for a signed-in person's (verified) email, for the setup screen */
export async function invitesFor(base: Queryable, email: string): Promise<InviteView[]> {
  return (await base.query<InviteView>(`${VIEW} where i.email = lower($1) and i.accepted_at is null and i.expires_at > now() order by i.created_at desc`, [email])).rows;
}

/** joins the company: the invitation has to be for this person's email, open and unexpired */
export async function acceptInvite(base: Queryable, inviteId: string, user: { id: string; email: string }): Promise<string> {
  const i = (await base.query<InviteView>(`${VIEW} where i.id = $1`, [inviteId])).rows[0];
  if (!i || i.accepted) throw new UserError("That invitation was already used or cancelled. Ask for a new one.");
  if (i.expired) throw new UserError("That invitation has expired. Ask whoever invited you for a new one.");
  if (i.email.toLowerCase() !== user.email.toLowerCase()) throw new UserError(`This invitation is for ${i.email}. Sign in with that address to accept it.`);
  const claimed = await base.query(`update invitations set accepted_at = now(), updated_at = now() where id = $1 and accepted_at is null returning id`, [i.id]);
  if (!claimed.rows.length) throw new UserError("That invitation was already used.");
  await base.query(
    `insert into company_members (company_id, user_id, role) values ($1, $2, $3)
     on conflict (company_id, user_id) do update set role = excluded.role, status = 'active', updated_at = now()`,
    [i.company_id, user.id, i.role],
  );
  return i.company_id;
}

/** every company this person can open, for the switcher */
export async function companiesOf(base: Queryable, userId: string): Promise<{ id: string; name: string; role: Role }[]> {
  return (await base.query<{ id: string; name: string; role: Role }>(
    `select c.id, c.name, m.role from company_members m join companies c on c.id = m.company_id where m.user_id = $1 and m.status = 'active' order by c.created_at`, [userId],
  )).rows;
}
