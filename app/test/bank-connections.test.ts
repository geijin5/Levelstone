import { beforeAll, describe, expect, it } from "vitest";
import { createHash, generateKeyPairSync, sign, type JsonWebKey } from "node:crypto";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { listFeed, bankAccounts } from "@/lib/services/banking";
import {
  connectBank, disconnectBank, handlePlaidWebhook, linkToken, listConnections, staleConnections, syncConnection,
} from "@/lib/services/bank-connections";
import { clearPlaidKeyCache, PlaidError, verifyPlaidWebhook, type PlaidAccount, type PlaidApi, type PlaidTxn, type SyncPage } from "@/lib/banking/plaid";
import { deleteAccount } from "@/lib/auth/service";
import { hashPassword } from "@/lib/auth/password";

const today = "2026-12-05";
const ACCOUNTS: PlaidAccount[] = [
  { account_id: "pa-check", name: "Business Checking", mask: "0001", type: "depository", subtype: "checking", balances: { current: 1520.25, available: 1500, iso_currency_code: "USD" } },
  { account_id: "pa-card", name: "Rewards Card", mask: "4242", type: "credit", subtype: "credit card", balances: { current: 310.5, available: null, iso_currency_code: "USD" } },
  { account_id: "pa-loan", name: "Truck loan", mask: "9999", type: "loan", subtype: "auto", balances: { current: 9000, available: null, iso_currency_code: "USD" } },
];
const txn = (id: string, account: string, amount: number, date: string, name: string, extra: Partial<PlaidTxn> = {}): PlaidTxn =>
  ({ transaction_id: id, account_id: account, amount, iso_currency_code: "USD", date, name, merchant_name: null, pending: false, ...extra });

/** a Plaid that answers from a script of sync pages */
function fakePlaid(opts: { pages?: SyncPage[][] } = {}) {
  const pages = opts.pages ?? [];
  let item = 0;
  const calls = { removed: [] as string[], linkTokens: [] as { userId: string; accessToken?: string }[], syncCursors: [] as (string | null)[] };
  const api: PlaidApi & { calls: typeof calls; failNext?: Error } = {
    calls,
    async linkToken(p) { calls.linkTokens.push(p); return "link-sandbox-123"; },
    async exchange(pt) {
      if (pt === "public-bad") throw new PlaidError("INVALID_PUBLIC_TOKEN", "INVALID_INPUT", "bad", 400);
      item++;
      return { accessToken: `access-sandbox-${item}`, itemId: `item-${item}-${pt}` };
    },
    async accounts() { return ACCOUNTS; },
    async sync(_t, cursor) {
      calls.syncCursors.push(cursor);
      if (api.failNext) { const e = api.failNext; api.failNext = undefined; throw e; }
      const round = pages.shift();
      if (!round) return { added: [], modified: [], removed: [], next_cursor: cursor ?? "c0", has_more: false };
      // hand the round back one page per call, the way Plaid pages
      const p = round.shift()!;
      if (round.length) pages.unshift(round);
      return p;
    },
    async removeItem(t) { calls.removed.push(t); },
    async verificationKey() { throw new Error("not used"); },
  };
  return api;
}

let base: BaseDb, db: Db, co: string, userId: string;
let other: Db, otherCo: string;

beforeAll(async () => {
  base = await freshDb();
  userId = await makeUser(base);
  db = asUser(base, userId);
  co = await createCompany(db, { name: "Feed Books", timezone: "America/New_York" });
  const o = await makeUser(base);
  other = asUser(base, o);
  otherCo = await createCompany(other, { name: "Someone Else", timezone: "America/New_York" });
});

const page = (p: Partial<SyncPage>): SyncPage => ({ added: [], modified: [], removed: [], next_cursor: "c1", has_more: false, ...p });

describe("connecting a bank", () => {
  it("saves the token encrypted where nobody signed in can read it, and makes an account per chosen feed", async () => {
    const api = fakePlaid();
    const id = await connectBank(base, db, co, {
      publicToken: "public-1", institutionName: "First Test Bank", startDate: "2026-09-01",
      accounts: [{ externalId: "pa-check", target: "new" }, { externalId: "pa-card", target: "new" }, { externalId: "pa-loan", target: "skip" }],
    }, today, api);
    const secret = (await base.query<{ access_token_enc: string }>(`select access_token_enc from bank_connection_secrets where connection_id = $1`, [id])).rows[0];
    expect(secret.access_token_enc).toMatch(/^v1:/);
    expect(secret.access_token_enc).not.toContain("access-sandbox");
    await expect(db.query(`select * from bank_connection_secrets`)).rejects.toThrow(/permission denied/);
    await expect(db.query(`insert into bank_connections (company_id, provider, institution_name, external_item_id) values ($1,'plaid','x','y')`, [co])).rejects.toThrow(/permission denied/);

    const conns = await listConnections(db, co);
    expect(conns).toHaveLength(1);
    expect(conns[0].institution_name).toBe("First Test Bank");
    expect(conns[0].accounts.map((a) => a.name).sort()).toEqual(["First Test Bank Business Checking ··0001", "First Test Bank Rewards Card ··4242"]);
    const types = (await db.query<{ name: string; account_type: string }>(`select name, account_type from accounts where company_id = $1 and name like 'First Test Bank%'`, [co])).rows;
    expect(Object.fromEntries(types.map((t) => [t.name, t.account_type]))).toEqual({ "First Test Bank Business Checking ··0001": "bank", "First Test Bank Rewards Card ··4242": "credit_card" });
    // someone else's books see nothing
    expect(await listConnections(other, co)).toEqual([]);
    expect((await other.query(`select 1 from bank_connections`)).rows).toHaveLength(0);
  });

  it("feeds an account you already have, and refuses one of the wrong kind or already connected", async () => {
    const checking = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
    const api = fakePlaid();
    await expect(connectBank(base, db, co, { publicToken: "public-2", institutionName: "Second Bank", startDate: "2026-09-01", accounts: [{ externalId: "pa-card", target: checking }] }, today, api))
      .rejects.toThrow(/credit card/);
    // nothing left behind, here or at Plaid
    expect((await base.query(`select 1 from bank_connections where institution_name = 'Second Bank'`)).rows).toHaveLength(0);
    expect(api.calls.removed).toEqual(["access-sandbox-1"]);

    await connectBank(base, db, co, { publicToken: "public-3", institutionName: "Second Bank", startDate: "2026-09-01", accounts: [{ externalId: "pa-check", target: checking }] }, today, api);
    const conns = await listConnections(db, co);
    expect(conns.find((c) => c.institution_name === "Second Bank")?.accounts.map((a) => a.name)).toEqual(["Checking"]);
    await expect(connectBank(base, db, co, { publicToken: "public-4", institutionName: "Third Bank", startDate: "2026-09-01", accounts: [{ externalId: "pa-check", target: checking }] }, today, api))
      .rejects.toThrow(/already has a bank connection/);
  });

  it("refuses a start date in the future or more than two years back, and a token Plaid rejects", async () => {
    const api = fakePlaid();
    const go = (startDate: string, publicToken = "public-x") => connectBank(base, db, co, { publicToken, institutionName: "B", startDate, accounts: [{ externalId: "pa-check", target: "new" }] }, today, api);
    await expect(go("2026-12-06")).rejects.toThrow(/future/);
    await expect(go("2024-12-04")).rejects.toThrow(/two years/);
    await expect(go("2026-01-01", "public-bad")).rejects.toThrow(/didn’t finish/);
  });

  it("a role that can only read can't connect a bank", async () => {
    const viewerId = await makeUser(base);
    await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'reports_only')`, [co, viewerId]);
    const viewer = asUser(base, viewerId);
    const api = fakePlaid();
    await expect(connectBank(base, viewer, co, { publicToken: "public-v", institutionName: "Viewer Bank", startDate: "2026-09-01", accounts: [{ externalId: "pa-check", target: "new" }] }, today, api)).rejects.toThrow();
    expect((await base.query(`select 1 from bank_connections where institution_name = 'Viewer Bank'`)).rows).toHaveLength(0);
    expect(api.calls.removed).toHaveLength(1);
  });
});

describe("syncing", () => {
  let conn: string, checkAcct: string, cardAcct: string;
  const api = fakePlaid({
    pages: [[
      page({
        added: [
          txn("t1", "pa-check", 42.5, "2026-11-20", "OFFICE DEPOT #123", { merchant_name: "Office Depot" }),
          txn("t2", "pa-check", -1200, "2026-11-21", "DEPOSIT CLIENT ACH"),
          txn("t3", "pa-check", 9.99, "2026-11-22", "COFFEE", { pending: true }), // waits until it posts
          txn("t4", "pa-check", 15, "2026-08-01", "BEFORE THE START DATE"),
        ],
        accounts: ACCOUNTS, next_cursor: "c-a", has_more: true,
      }),
      page({ added: [txn("t5", "pa-card", 64.2, "2026-11-23", "FUEL STOP"), txn("t6", "pa-loan", 300, "2026-11-23", "LOAN PAYMENT")], next_cursor: "c-b" }),
    ], [
      page({
        modified: [txn("t1", "pa-check", 45.5, "2026-11-20", "OFFICE DEPOT #123")],
        removed: [{ transaction_id: "t2" }],
        next_cursor: "c-c",
      }),
    ]],
  });

  beforeAll(async () => {
    conn = await connectBank(base, db, co, { publicToken: "public-s", institutionName: "Sync Bank", startDate: "2026-09-01", accounts: [{ externalId: "pa-check", target: "new" }, { externalId: "pa-card", target: "new" }] }, today, api);
    const ids = (await db.query<{ account_id: string; external_account_id: string }>(`select account_id, external_account_id from bank_accounts where connection_id = $1`, [conn])).rows;
    checkAcct = ids.find((r) => r.external_account_id === "pa-check")!.account_id;
    cardAcct = ids.find((r) => r.external_account_id === "pa-card")!.account_id;
  });

  it("brings in posted lines from the start date, with our signs, every page, and the bank's balances", async () => {
    expect(await syncConnection(base, conn, api)).toEqual({ added: 3, updated: 0, removed: 0, autoAdded: 0 });
    const check = await listFeed(db, co, { accountId: checkAcct, tab: "for_review" });
    expect(check.map((l) => [l.description, l.amount_cents]).sort()).toEqual([["DEPOSIT CLIENT ACH", 120000], ["OFFICE DEPOT #123", -4250]]);
    const card = await listFeed(db, co, { accountId: cardAcct, tab: "for_review" });
    expect(card.map((l) => [l.description, l.amount_cents])).toEqual([["FUEL STOP", -6420]]); // a charge: money out, owed goes up
    const cards = await bankAccounts(db, co);
    expect(cards.find((a) => a.account_id === checkAcct)?.bank_cents).toBe(152025);
    expect(cards.find((a) => a.account_id === cardAcct)?.bank_cents).toBe(31050);
    const c = (await base.query<{ sync_cursor: string; status: string }>(`select sync_cursor, status from bank_connections where id = $1`, [conn])).rows[0];
    expect(c).toEqual({ sync_cursor: "c-b", status: "ok" });
    expect(api.calls.syncCursors).toEqual([null, "c-a"]);
  });

  it("picks up from the cursor: a changed line still under review changes, a removed one goes", async () => {
    expect(await syncConnection(base, conn, api)).toEqual({ added: 0, updated: 1, removed: 1, autoAdded: 0 });
    expect(api.calls.syncCursors.at(-1)).toBe("c-b");
    const check = await listFeed(db, co, { accountId: checkAcct, tab: "for_review" });
    expect(check.map((l) => [l.description, l.amount_cents])).toEqual([["OFFICE DEPOT #123", -4550]]);
    // nothing new: no change, and the same lines aren't brought in twice
    expect(await syncConnection(base, conn, api)).toEqual({ added: 0, updated: 0, removed: 0, autoAdded: 0 });
  });

  it("starts over when Plaid's data changes mid-way, and marks a bank that needs signing in again", async () => {
    api.failNext = new PlaidError("TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION", "TRANSACTIONS_ERROR", "changed", 400);
    expect(await syncConnection(base, conn, api)).toMatchObject({ added: 0 });
    api.failNext = new PlaidError("ITEM_LOGIN_REQUIRED", "ITEM_ERROR", "login", 400);
    expect(await syncConnection(base, conn, api)).toEqual({ skipped: "needs_reauth" });
    expect((await listConnections(db, co)).find((c) => c.id === conn)).toMatchObject({ status: "needs_reauth", error_code: "ITEM_LOGIN_REQUIRED" });
    // the daily job leaves it alone until someone reconnects
    expect(await staleConnections(base)).not.toContain(conn);
    // reconnecting asks Plaid for a Link token in update mode, with this item's token
    await linkToken(base, co, userId, conn, api);
    expect(api.calls.linkTokens.at(-1)).toEqual({ userId, accessToken: expect.stringMatching(/^access-sandbox-/) });
  });

  it("disconnecting removes it at Plaid and keeps every line already brought in", async () => {
    const before = (await listFeed(db, co, { accountId: checkAcct, tab: "for_review" })).length;
    await disconnectBank(base, co, conn, api);
    expect(api.calls.removed.at(-1)).toMatch(/^access-sandbox-/);
    expect((await listConnections(db, co)).find((c) => c.id === conn)).toBeUndefined();
    expect((await base.query(`select 1 from bank_connection_secrets where connection_id = $1`, [conn])).rows).toHaveLength(0);
    expect((await listFeed(db, co, { accountId: checkAcct, tab: "for_review" })).length).toBe(before);
  });
});

describe("Plaid webhooks", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as JsonWebKey;
  const keys = { async verificationKey(kid: string) { if (kid !== "kid-1") throw new Error("no such key"); return { ...jwk, kid, alg: "ES256", use: "sig", created_at: 1, expired_at: null }; } };
  const now = 1_780_000_000;
  const jwtFor = (body: string, o: { iat?: number; alg?: string; sha?: string } = {}) => {
    const enc = (x: object) => Buffer.from(JSON.stringify(x)).toString("base64url");
    const head = enc({ alg: o.alg ?? "ES256", kid: "kid-1", typ: "JWT" });
    const claims = enc({ iat: o.iat ?? now, request_body_sha256: o.sha ?? createHash("sha256").update(body).digest("hex") });
    const sig = sign("sha256", Buffer.from(`${head}.${claims}`), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
    return `${head}.${claims}.${sig}`;
  };

  it("accepts Plaid's signature, and rejects a changed body, an old or missing one, or another algorithm", async () => {
    clearPlaidKeyCache();
    const body = JSON.stringify({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: "x" });
    expect(await verifyPlaidWebhook(body, jwtFor(body), keys, now)).toBe(true);
    expect(await verifyPlaidWebhook(body.replace("x", "y"), jwtFor(body), keys, now)).toBe(false);
    expect(await verifyPlaidWebhook(body, jwtFor(body, { iat: now - 301 }), keys, now)).toBe(false);
    expect(await verifyPlaidWebhook(body, null, keys, now)).toBe(false);
    expect(await verifyPlaidWebhook(body, jwtFor(body, { alg: "none" }), keys, now)).toBe(false);
    const forged = jwtFor(body).split(".");
    forged[2] = Buffer.from("not a signature").toString("base64url");
    expect(await verifyPlaidWebhook(body, forged.join("."), keys, now)).toBe(false);
  });

  it("asks for a sync on news, and tracks a bank that needs signing in again or was cut off", async () => {
    const api = fakePlaid();
    const conn = await connectBank(base, db, co, { publicToken: "public-w", institutionName: "Hook Bank", startDate: "2026-09-01", accounts: [{ externalId: "pa-check", target: "new" }] }, today, api);
    const item = (await base.query<{ external_item_id: string }>(`select external_item_id from bank_connections where id = $1`, [conn])).rows[0].external_item_id;
    const hook = (o: object) => handlePlaidWebhook(base, JSON.stringify({ item_id: item, ...o }));
    expect(await hook({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE" })).toEqual({ note: "sync", sync: conn });
    await hook({ webhook_type: "ITEM", webhook_code: "ERROR", error: { error_code: "ITEM_LOGIN_REQUIRED" } });
    expect((await listConnections(db, co)).find((c) => c.id === conn)?.status).toBe("needs_reauth");
    // no sync while it can't sign in
    expect((await hook({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE" })).sync).toBeNull();
    expect(await hook({ webhook_type: "ITEM", webhook_code: "LOGIN_REPAIRED" })).toEqual({ note: "repaired", sync: conn });
    await hook({ webhook_type: "ITEM", webhook_code: "USER_PERMISSION_REVOKED" });
    expect((await listConnections(db, co)).find((c) => c.id === conn)?.status).toBe("disconnected");
    expect(await syncConnection(base, conn, api)).toEqual({ skipped: "disconnected" });
    expect((await handlePlaidWebhook(base, JSON.stringify({ item_id: "someone-elses", webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE" }))).sync).toBeNull();
  });
});

describe("deleting an account", () => {
  it("removes its bank connections at Plaid too", async () => {
    const id = await makeUser(base, "leaving-bank@example.test");
    await base.query(`update app_auth.users set password_hash = $2 where id = $1`, [id, await hashPassword("a-long-password-1")]);
    const mine = asUser(base, id);
    const c = await createCompany(mine, { name: "Leaving Books", timezone: "America/New_York" });
    const api = fakePlaid();
    await connectBank(base, mine, c, { publicToken: "public-del", institutionName: "Gone Bank", startDate: "2026-09-01", accounts: [{ externalId: "pa-check", target: "new" }] }, today, api);
    await deleteAccount({ db: base, transport: captureTransport(), appUrl: "http://localhost", ip: "127.0.0.1" }, { id, email: "leaving-bank@example.test" } as never, "a-long-password-1", api);
    expect(api.calls.removed).toEqual(["access-sandbox-1"]);
    expect((await base.query(`select 1 from bank_connections where company_id = $1`, [c])).rows).toHaveLength(0);
  });
  void otherCo;
});

describe("banks that sign in on their own site (phone browsers)", () => {
  it("asks Plaid to send people back to PLAID_REDIRECT_URI, only when it's set", async () => {
    const { plaid } = await import("@/lib/banking/plaid");
    const saved = { ...process.env };
    const bodies: Record<string, unknown>[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ link_token: "link-sandbox-x" }), { status: 200 });
    }) as unknown as typeof fetch;
    try {
      Object.assign(process.env, { PLAID_CLIENT_ID: "id", PLAID_SECRET: "secret", PLAID_ENV: "sandbox" });
      delete process.env.PLAID_REDIRECT_URI;
      await plaid.linkToken({ userId: "u1" });
      process.env.PLAID_REDIRECT_URI = "https://books.example.test/banking/connections/oauth";
      await plaid.linkToken({ userId: "u1" });
      await plaid.linkToken({ userId: "u1", accessToken: "access-x" }); // reconnecting too
    } finally {
      globalThis.fetch = realFetch;
      process.env = saved;
    }
    expect(bodies[0]).not.toHaveProperty("redirect_uri");
    expect(bodies[1]).toMatchObject({ redirect_uri: "https://books.example.test/banking/connections/oauth", products: ["transactions"] });
    expect(bodies[2]).toMatchObject({ redirect_uri: "https://books.example.test/banking/connections/oauth", access_token: "access-x" });
    expect(bodies[2]).not.toHaveProperty("products");
  });
});
