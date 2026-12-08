import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany, getCompany } from "@/lib/services/company";
import {
  acceptInvite, cancelInvite, changeRole, companiesOf, inviteByToken, inviteMember, invitesFor, listMembers, removeMember,
} from "@/lib/services/members";

// Users and roles: invite by email, join with the link, change roles, remove; always one admin.

let base: BaseDb, owner: Db, ownerId: string, co: string, bobId: string, bob: Db;
const t = captureTransport();
const opts = { appUrl: "https://books.example", transport: t, backoffMs: [] };
const OWNER = { email: "owner@members.example" };

beforeAll(async () => {
  base = await freshDb();
  ownerId = await makeUser(base, OWNER.email);
  owner = asUser(base, ownerId);
  co = await createCompany(owner, { name: "Members Books", timezone: "America/New_York" });
  bobId = await makeUser(base, "bob@members.example");
  bob = asUser(base, bobId);
});

describe("users and roles", () => {
  it("invites by email; the link opens the invitation; only that address can accept it", async () => {
    await inviteMember(owner, co, { id: ownerId, ...OWNER }, { email: " Bob@Members.example ", role: "accountant" }, opts);
    const m = t.sent.at(-1)!;
    expect(m.to).toBe("bob@members.example");
    expect(m.subject).toBe("owner@members.example invited you to Members Books on Levelstone");
    const token = decodeURIComponent(m.text.match(/invite\?token=([^\s]+)/)![1]);
    const inv = (await inviteByToken(base, token))!;
    expect(inv).toMatchObject({ company: "Members Books", email: "bob@members.example", role: "accountant", expired: false, accepted: false });
    expect(await invitesFor(base, "bob@members.example")).toHaveLength(1);

    const eve = await makeUser(base, "eve@members.example");
    await expect(acceptInvite(base, inv.id, { id: eve, email: "eve@members.example" })).rejects.toThrow(/for bob@members.example/);
    expect(await acceptInvite(base, inv.id, { id: bobId, email: "bob@members.example" })).toBe(co);
    await expect(acceptInvite(base, inv.id, { id: bobId, email: "bob@members.example" })).rejects.toThrow(/already used/);
    expect((await getCompany(bob))?.role).toBe("accountant");
    const { members, invites } = await listMembers(owner, co, ownerId);
    expect(members.map((x) => [x.email, x.role, x.you])).toEqual([["owner@members.example", "admin", true], ["bob@members.example", "accountant", false]]);
    expect(invites).toEqual([]);
  });

  it("someone with access can't be invited again; only admins can invite", async () => {
    await expect(inviteMember(owner, co, { id: ownerId, ...OWNER }, { email: "bob@members.example", role: "standard" }, opts)).rejects.toThrow(/already has access/);
    await expect(inviteMember(bob, co, { id: bobId, email: "bob@members.example" }, { email: "x@members.example", role: "admin" }, opts)).rejects.toThrow();
    await expect(changeRole(bob, co, (await listMembers(owner, co, ownerId)).members[1].id, "admin")).rejects.toThrow();
  });

  it("a new invite replaces the old; it can be cancelled", async () => {
    await inviteMember(owner, co, { id: ownerId, ...OWNER }, { email: "cara@members.example", role: "reports_only" }, opts);
    await inviteMember(owner, co, { id: ownerId, ...OWNER }, { email: "cara@members.example", role: "standard" }, opts);
    const { invites } = await listMembers(owner, co, ownerId);
    expect(invites.map((i) => [i.email, i.role])).toEqual([["cara@members.example", "standard"]]);
    await cancelInvite(owner, co, invites[0].id);
    expect((await listMembers(owner, co, ownerId)).invites).toEqual([]);
    expect(await invitesFor(base, "cara@members.example")).toEqual([]);
  });

  it("roles change; the last admin can't be demoted or removed; removing ends access", async () => {
    const [me, b] = (await listMembers(owner, co, ownerId)).members;
    await expect(changeRole(owner, co, me.id, "standard")).rejects.toThrow(/has to be an admin/);
    await expect(removeMember(owner, co, me.id)).rejects.toThrow(/has to be an admin/);
    await changeRole(owner, co, b.id, "reports_only");
    expect((await getCompany(bob))?.role).toBe("reports_only");
    await removeMember(owner, co, b.id);
    expect(await getCompany(bob)).toBeNull();
    expect(await companiesOf(base, bobId)).toEqual([]);
  });

  it("someone in two companies opens the one they picked", async () => {
    const other = await createCompany(bob, { name: "Bob's Own Books", timezone: "America/New_York" });
    await inviteMember(owner, co, { id: ownerId, ...OWNER }, { email: "bob@members.example", role: "standard" }, opts);
    const token = decodeURIComponent(t.sent.at(-1)!.text.match(/invite\?token=([^\s]+)/)![1]);
    await acceptInvite(base, (await inviteByToken(base, token))!.id, { id: bobId, email: "bob@members.example" });
    expect((await companiesOf(base, bobId)).map((c) => c.name).sort()).toEqual(["Bob's Own Books", "Members Books"]);
    expect((await getCompany(bob))?.id).toBe(co); // the older company first
    expect((await getCompany(bob, other))?.id).toBe(other);
    expect((await getCompany(bob, "00000000-0000-0000-0000-000000000000"))?.id).toBe(co);
  });
});
