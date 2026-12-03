import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { createCompany, getCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice, createPayment } from "@/lib/services/transactions";
import { can, PERMISSION_RULES, type Role } from "@/lib/auth/permissions";
import { asUser, freshDb, makeUser } from "./helpers";

/**
 * The access rule, tested the way it fails in real life: a second signed-in user asks for
 * everything and must get nothing. Plus each role against what it may write.
 */
let base: BaseDb;
let alice: Db, bob: Db;
let aliceId: string;
let co: string;
let companyTables: string[];

beforeAll(async () => {
  base = await freshDb();
  aliceId = await makeUser(base, "alice@example.test");
  alice = asUser(base, aliceId);
  bob = asUser(base, await makeUser(base, "bob@example.test"));
  co = await createCompany(alice, { name: "Alice's Books", timezone: "UTC" });
  const cust = await createContact(alice, co, { kind: "customer", displayName: "A Customer", email: "c@example.test" });
  const income = (await alice.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  const checking = (await alice.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
  const item = await createItem(alice, co, { name: "Work", type: "service", unitPriceCents: 10000, incomeAccountId: income });
  const inv = await createInvoice(alice, co, { customerId: cust, txnDate: "2026-11-01", dueDate: "2026-12-01", lines: [{ itemId: item, qty: "1", rateCents: "10000" }] });
  await createPayment(alice, co, { customerId: cust, txnDate: "2026-11-05", depositToAccountId: checking, amountCents: 10000, applications: [{ invoiceId: inv, amountCents: 10000 }] });
  companyTables = (await base.query<{ table_name: string }>(
    `select table_name from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
      where c.table_schema = 'public' and c.column_name = 'company_id' and t.table_type = 'BASE TABLE' order by 1`,
  )).rows.map((r) => r.table_name);
});

const count = async (db: Db, sql: string, params: unknown[] = []) => Number((await db.query<{ n: number }>(sql, params)).rows[0].n);

describe("a second user gets nothing back", () => {
  it("covers every company table, and Alice really has data in them", async () => {
    expect(companyTables.length).toBeGreaterThan(30);
    for (const t of ["accounts", "contacts", "items", "transactions", "transaction_lines", "ledger_entries", "transaction_links", "audit_events", "company_members"]) {
      expect(await count(alice, `select count(*)::int n from ${t}`), t).toBeGreaterThan(0);
    }
  });

  it("Bob reads zero rows from every company table", async () => {
    for (const t of companyTables) {
      const n = await bob.query(`select count(*)::int n from ${t}`).then((r) => Number((r.rows[0] as { n: number }).n), () => 0);
      expect(n, t).toBe(0);
    }
    expect(await count(bob, `select count(*)::int n from companies`)).toBe(0);
    expect(await getCompany(bob)).toBeNull();
  });

  it("Bob can't write into Alice's company, even knowing its id", async () => {
    await expect(createContact(bob, co, { kind: "customer", displayName: "Sneaky" })).rejects.toThrow(/row-level security|violates/i);
    const r = await bob.query(`update accounts set name = 'pwned' where company_id = $1 returning id`, [co]);
    expect(r.rows).toHaveLength(0);
    const d = await bob.query(`delete from contacts where company_id = $1 returning id`, [co]);
    expect(d.rows).toHaveLength(0);
    await expect(bob.query(`update companies set closing_date = '2030-01-01' where id = $1`, [co]).then((x) => x.rows.length)).resolves.toBe(0);
    await expect(bob.query(`insert into company_members (company_id, user_id, role) values ($1, app_auth.uid(), 'admin')`, [co])).rejects.toThrow();
  });

  it("users never see the auth tables, webhook log or secrets", async () => {
    for (const t of ["app_auth.users", "app_auth.sessions", "app_auth.tokens", "app_auth.system_emails", "webhook_events", "company_secrets", "_migrations"]) {
      await expect(alice.query(`select * from ${t} limit 1`), t).rejects.toThrow(/permission denied/i);
    }
  });

  it("no user id means no rows", async () => {
    const rows = await base.transaction(async (tx) => {
      await tx.query(`select set_config('role', 'authenticated', true)`);
      return (await tx.query(`select id from accounts`)).rows;
    });
    expect(rows).toHaveLength(0);
  });

  it("nobody can forge or erase audit history", async () => {
    await expect(alice.query(`insert into audit_events (company_id, entity_type, entity_id, action) values ($1, 'x', gen_random_uuid(), 'insert')`, [co])).rejects.toThrow(/permission denied/i);
    await expect(alice.query(`delete from audit_events`)).rejects.toThrow(/permission denied/i);
  });
});

describe("roles: the database and can() agree", () => {
  const roles: Role[] = ["admin", "standard", "accountant", "reports_only", "time_only"];
  const users: Partial<Record<Role, Db>> = {};

  beforeAll(async () => {
    for (const role of roles) {
      if (role === "admin") { users.admin = alice; continue; }
      const id = await makeUser(base, `${role}@example.test`);
      await base.query(`insert into company_members (company_id, user_id, role) values ($1, $2, $3)`, [co, id, role]);
      users[role] = asUser(base, id);
    }
  });

  it.each(roles)("%s", async (role) => {
    const db = users[role]!;
    // read
    expect((await count(db, `select count(*)::int n from accounts`)) > 0).toBe(can(role, "read"));
    // write a contact
    const wrote = await createContact(db, co, { kind: "customer", displayName: `By ${role}` }).then(() => true, () => false);
    expect(wrote, "write").toBe(can(role, "write"));
    // company settings
    const changed = (await db.query(`update companies set industry = $2 where id = $1 returning id`, [co, role])).rows.length > 0;
    expect(changed, "manage_company").toBe(can(role, "manage_company"));
    // audit log
    const sees = (await count(db, `select count(*)::int n from audit_events`)) > 0;
    expect(sees, "read_audit").toBe(can(role, "read_audit"));
  });

  it("every action names at least one role, and admin can do everything", () => {
    for (const [action, rs] of Object.entries(PERMISSION_RULES)) {
      expect(rs.length, action).toBeGreaterThan(0);
      expect(rs, action).toContain("admin");
    }
  });
});
