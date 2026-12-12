import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { readFileSync } from "node:fs";
import { deleteAccount } from "@/lib/auth/service";
import { hashPassword } from "@/lib/auth/password";
import { connectSquare, disconnectSquare, syncSquare, squareTokensOf } from "@/lib/services/square-feed";
import { listConnections, staleConnections } from "@/lib/services/bank-connections";
import { SquareError, type SquareApi, type SquarePayment, type SquarePayout, type SquarePayoutEntry, type SquareRefund } from "@/lib/banking/square";

const usd = (amount: number) => ({ amount, currency: "USD" });

function fakeSquare(merchantId = "M1") {
  const data = { payments: [] as SquarePayment[], refunds: [] as SquareRefund[], payouts: [] as SquarePayout[], entries: {} as Record<string, SquarePayoutEntry[]> };
  const calls = { revoked: [] as string[], refreshed: 0, ranges: [] as string[] };
  const api: SquareApi & { data: typeof data; calls: typeof calls; failNext?: Error; expiresAt: string } = {
    data, calls, expiresAt: "2099-01-01T00:00:00Z",
    authorizeUrl: (s) => `https://square.test/authorize?state=${s}`,
    async exchange(code) {
      if (code === "bad") throw new SquareError("INVALID_CODE", "bad code", 400);
      return { access: `tok-${code}`, refresh: "ref-1", expiresAt: api.expiresAt, merchantId };
    },
    async refresh() { calls.refreshed++; return { access: "tok-refreshed", refresh: "ref-2", expiresAt: "2099-01-01T00:00:00Z" }; },
    async revoke(t) { calls.revoked.push(t); },
    async merchant() { return { id: merchantId, name: "Corner Cafe", currency: "USD" }; },
    async locations() {
      if (api.failNext) { const e = api.failNext; api.failNext = undefined; throw e; }
      return [{ id: "L1", name: "Main street" }];
    },
    async payments(_t, _l, begin, end) { calls.ranges.push(`${begin}..${end}`); return data.payments; },
    async refunds() { return data.refunds; },
    async payouts() { return data.payouts; },
    async payoutEntries(_t, id) { return data.entries[id] ?? []; },
  };
  return api;
}

let base: BaseDb, db: Db, co: string;

beforeAll(async () => {
  base = await freshDb();
  const u = await makeUser(base);
  db = asUser(base, u);
  co = await createCompany(db, { name: "Cafe Books", timezone: "America/New_York" });
});

const lines = async (connectionId: string) =>
  (await base.query<{ external_id: string; posted_date: string; amount_cents: string; description: string }>(
    `select f.external_id, f.posted_date::text, f.amount_cents::text, f.description from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
      where b.connection_id = $1 order by f.external_id`, [connectionId],
  )).rows;

describe("a Square feed", () => {
  let id: string;
  const api = fakeSquare();

  it("connects through Square's sign-in, keeps the tokens encrypted, and makes a Square account", async () => {
    id = await connectSquare(base, db, co, "code-1", { startDate: "2026-11-01", target: "new", connectionId: null }, api);
    const enc = (await base.query<{ access_token_enc: string }>(`select access_token_enc from bank_connection_secrets where connection_id = $1`, [id])).rows[0].access_token_enc;
    expect(enc).toMatch(/^v1:/);
    expect(enc).not.toContain("tok-code-1");
    const c = await listConnections(db, co);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ institution_name: "Square: Corner Cafe" });
    expect(c[0].accounts[0].name).toBe("Square");
    // nobody signed in can read the tokens or make a connection by hand, and other people see nothing
    await expect(db.query(`select * from bank_connection_secrets`)).rejects.toThrow(/permission denied/);
    await expect(db.query(`insert into bank_connections (company_id, provider, institution_name, external_item_id) values ($1,'square','x','y')`, [co])).rejects.toThrow(/permission denied/);
    expect(await listConnections(asUser(base, await makeUser(base)), co)).toEqual([]);
  });

  it("won't connect the same Square account twice", async () => {
    await expect(connectSquare(base, db, co, "code-2", { startDate: "2026-11-01", target: "new", connectionId: null }, api)).rejects.toThrow(/already connected/);
    expect(api.calls.revoked).toContain("tok-code-2");
  });

  it("brings in card sales, fees, refunds and payouts, skips cash, and doesn't repeat them", async () => {
    api.data.payments = [
      // 23:30 in New York on Nov 20 is Nov 21 in UTC: the date is where the business is
      { id: "p1", created_at: "2026-11-21T04:30:00Z", status: "COMPLETED", source_type: "CARD", total_money: usd(2150), processing_fee: [{ amount_money: usd(65) }], receipt_number: "ab12", card_details: { card: { card_brand: "VISA", last_4: "1111" } } },
      { id: "p2", created_at: "2026-11-22T15:00:00Z", status: "COMPLETED", source_type: "CASH", total_money: usd(900) },
      { id: "p3", created_at: "2026-11-22T16:00:00Z", status: "FAILED", source_type: "CARD", total_money: usd(500) },
      { id: "p4", created_at: "2026-10-15T16:00:00Z", status: "COMPLETED", source_type: "CARD", total_money: usd(700) }, // before the start date
    ];
    api.data.refunds = [{ id: "r1", created_at: "2026-11-23T15:00:00Z", status: "COMPLETED", payment_id: "p1", amount_money: usd(1000), processing_fee: [{ amount_money: usd(-30) }] }];
    api.data.payouts = [{ id: "po1", created_at: "2026-11-24T10:00:00Z", arrival_date: "2026-11-25", status: "PAID", amount_money: usd(1085) }];
    const r = await syncSquare(base, id, api, new Date("2026-12-01T12:00:00Z"));
    expect(r).toMatchObject({ added: 5 });
    expect(await lines(id)).toEqual([
      { external_id: "square:fee:p1", posted_date: "2026-11-20", amount_cents: "-65", description: "Square processing fee on sale #ab12" },
      { external_id: "square:pay:p1", posted_date: "2026-11-20", amount_cents: "2150", description: "Square sale #ab12 · Visa ··1111" },
      { external_id: "square:po:po1", posted_date: "2026-11-25", amount_cents: "-1085", description: "Square payout to your bank" },
      { external_id: "square:ref:r1", posted_date: "2026-11-23", amount_cents: "-1000", description: "Square refund to a customer" },
      { external_id: "square:reffee:r1", posted_date: "2026-11-23", amount_cents: "30", description: "Square fee returned on a refund" },
    ]);
    // the second sync reads a week back for late fees, but adds nothing twice
    const again = await syncSquare(base, id, api);
    expect(again).toMatchObject({ added: 0 });
    expect(api.calls.ranges.at(-1)!.startsWith("2026-11-24T12:00:00.000Z")).toBe(true);
  });

  it("refreshes an access token that's about to run out", async () => {
    const other = fakeSquare("M2");
    other.expiresAt = new Date(Date.now() + 3600_000).toISOString();
    const co2 = await createCompany(db, { name: "Second Books", timezone: "America/New_York" });
    const id2 = await connectSquare(base, db, co2, "c", { startDate: "2026-11-01", target: "new", connectionId: null }, other);
    await syncSquare(base, id2, other);
    expect(other.calls.refreshed).toBe(1);
    expect(await squareTokensOf(base, [co2])).toEqual(["tok-refreshed"]);
  });

  it("marks the connection for signing in again when Square refuses the token, and syncs it daily", async () => {
    expect(await staleConnections(base)).not.toContain(id);
    api.failNext = new SquareError("UNAUTHORIZED", "revoked", 401);
    expect(await syncSquare(base, id, api)).toEqual({ skipped: "needs_reauth" });
    expect((await listConnections(db, co))[0].status).toBe("needs_reauth");
    // signing in again with the same Square account fixes it
    await connectSquare(base, db, co, "code-3", { startDate: "2026-11-01", target: "new", connectionId: id }, api);
    expect((await listConnections(db, co))[0].status).toBe("ok");
    await base.query(`update bank_connections set last_synced_at = now() - interval '13 hours' where id = $1`, [id]);
    expect(await staleConnections(base)).toContain(id);
  });

  it("disconnects at Square and keeps every line already brought in", async () => {
    const before = (await lines(id)).length;
    await disconnectSquare(base, co, id, api);
    expect(api.calls.revoked).toContain("tok-code-3");
    expect(await listConnections(db, co)).toHaveLength(0);
    expect((await base.query(`select 1 from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id join accounts a on a.id = b.account_id where a.company_id = $1 and f.external_id like 'square:%'`, [co])).rows).toHaveLength(before);
  });

  it("refuses a bad code without saving anything", async () => {
    await expect(connectSquare(base, db, co, "bad", { startDate: "2026-11-01", target: "new", connectionId: null }, fakeSquare("M9"))).rejects.toThrow(/didn’t finish/);
    expect(await listConnections(db, co)).toHaveLength(0);
  });
});

describe("around a Square connection", () => {
  it("a role that can only read can't connect one, and nothing is left behind", async () => {
    const viewerId = await makeUser(base);
    await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'reports_only')`, [co, viewerId]);
    const api = fakeSquare("M-viewer");
    await expect(connectSquare(base, asUser(base, viewerId), co, "v", { startDate: "2026-11-01", target: "new", connectionId: null }, api)).rejects.toThrow();
    expect((await base.query(`select 1 from bank_connections where external_item_id = 'M-viewer'`)).rows).toHaveLength(0);
    expect(api.calls.revoked).toEqual(["tok-v"]);
  });

  it("deleting an account gives its Square access back", async () => {
    const id = await makeUser(base, "leaving-square@example.test");
    await base.query(`update app_auth.users set password_hash = $2 where id = $1`, [id, await hashPassword("a-long-password-1")]);
    const mine = asUser(base, id);
    const c = await createCompany(mine, { name: "Leaving Books", timezone: "America/New_York" });
    const api = fakeSquare("M-leaving");
    await connectSquare(base, mine, c, "bye", { startDate: "2026-11-01", target: "new", connectionId: null }, api);
    await deleteAccount({ db: base, transport: captureTransport(), appUrl: "http://localhost", ip: "127.0.0.1" }, { id, email: "leaving-square@example.test" } as never, "a-long-password-1", api);
    expect(api.calls.revoked).toEqual(["tok-bye"]);
    expect((await base.query(`select 1 from bank_connections where company_id = $1`, [c])).rows).toHaveLength(0);
  });
});

describe("migration 0025: Plaid is removed", () => {
  it("drops Plaid connections, and keeps their accounts and lines and any Square connection", async () => {
    const c = await createCompany(db, { name: "Had Plaid", timezone: "America/New_York" });
    const sq = await connectSquare(base, db, c, "keep", { startDate: "2026-11-01", target: "new", connectionId: null }, fakeSquare("M-keep"));
    await base.query(`alter table bank_connections drop constraint bank_connections_provider_check`);
    const conn = (await base.query<{ id: string }>(`insert into bank_connections (company_id, provider, institution_name, external_item_id) values ($1,'plaid','Old Bank','item-1') returning id`, [c])).rows[0].id;
    await base.query(`insert into bank_connection_secrets (connection_id, access_token_enc) values ($1,'v1:x')`, [conn]);
    const checking = (await base.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [c])).rows[0].id;
    const ba = (await base.query<{ id: string }>(
      `insert into bank_accounts (company_id, account_id, name, connection_id, external_account_id) values ($1,$2,'Checking',$3,'pa-1')
       on conflict (account_id) do update set connection_id = excluded.connection_id returning id`, [c, checking, conn])).rows[0].id;
    await base.query(`insert into bank_feed_txns (company_id, bank_account_id, external_id, posted_date, amount_cents, description, payee_guess) values ($1,$2,'plaid:t1','2026-11-20',-500,'COFFEE','Coffee')`, [c, ba]);

    for (const q of readFileSync("db/migrations/0025_remove_plaid.sql", "utf8").replace(/^--.*$/gm, "").split(";").filter((x) => x.trim())) await base.query(q);

    expect((await listConnections(db, c)).map((x) => x.id)).toEqual([sq]);
    expect((await base.query(`select 1 from bank_connection_secrets where connection_id = $1`, [conn])).rows).toHaveLength(0);
    expect((await base.query(`select connection_id from bank_accounts where id = $1`, [ba])).rows).toEqual([{ connection_id: null }]);
    expect((await base.query(`select 1 from bank_feed_txns where bank_account_id = $1`, [ba])).rows).toHaveLength(1);
    await expect(base.query(`insert into bank_connections (company_id, provider, institution_name, external_item_id) values ($1,'plaid','x','y')`, [c])).rejects.toThrow(/provider_check/);
  });
});
