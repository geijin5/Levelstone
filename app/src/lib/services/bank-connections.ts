import { createHash } from "node:crypto";
import { z } from "zod";
import type { BaseDb, Db, Queryable } from "@/lib/db/core";
import { decryptField, encryptField } from "@/lib/crypto/secrets";
import { guessPayee } from "@/lib/banking/parse";
import { plaid as livePlaid, PlaidError, type PlaidAccount, type PlaidApi, type PlaidTxn, type SyncPage } from "@/lib/banking/plaid";
import { createAccount } from "./accounting";
import { suggestNewLines } from "./banking";
import { UserError } from "./lists";
import { disconnectSquare, syncSquare } from "./square-feed";
import type { SquareApi } from "@/lib/banking/square";

/**
 * Bank feeds through Plaid (S06, F01).
 *
 * Connect: the browser opens Plaid Link with a link token from us; the person picks their bank and
 * signs in there (we never see their bank password); Link hands back a public token, which the
 * server exchanges for an access token. That token is encrypted and kept where only the server can
 * read it. Each account they chose becomes a feed into a bank or card account in the books.
 *
 * Sync: /transactions/sync from the saved cursor, when Plaid's webhook says there's news, when
 * someone presses Refresh, and once a day as a fallback. New posted lines land in For review like
 * an imported statement, and get the same suggestions and rules. Pending lines are left until
 * they post, so nothing changes amount after you've filed it.
 */

const uuid = z.string().uuid();
const within = (tx: Queryable): Pick<Db, "transaction"> => ({ transaction: (fn) => fn(tx) });

export type ConnectionRow = {
  id: string; provider: "plaid" | "square"; institution_name: string; status: "ok" | "needs_reauth" | "error" | "disconnected"; error_code: string | null;
  last_synced_at: string | null; created_at: string;
  accounts: { account_id: string; name: string; mask: string | null }[];
};

/** connections with their accounts. Any member can read; works with userDb (RLS) */
export async function listConnections(db: Queryable, companyId: string): Promise<ConnectionRow[]> {
  const r = await db.query<Omit<ConnectionRow, "accounts">>(
    `select id, provider, institution_name, status, error_code, last_synced_at::text, created_at::text from bank_connections where company_id = $1 order by institution_name, created_at`,
    [companyId],
  );
  if (!r.rows.length) return [];
  const accts = await db.query<{ connection_id: string; account_id: string; name: string; mask: string | null }>(
    `select b.connection_id, b.account_id, a.name, b.mask from bank_accounts b join accounts a on a.id = b.account_id
      where b.company_id = $1 and b.connection_id is not null order by a.name`,
    [companyId],
  );
  return r.rows.map((c) => ({ ...c, accounts: accts.rows.filter((a) => a.connection_id === c.id).map(({ connection_id: _c, ...a }) => (void _c, a)) }));
}

async function tokenFor(base: Queryable, companyId: string, connectionId: string): Promise<string> {
  const r = await base.query<{ access_token_enc: string }>(
    `select s.access_token_enc from bank_connection_secrets s join bank_connections c on c.id = s.connection_id where c.id = $1 and c.company_id = $2`,
    [connectionId, companyId],
  );
  const t = decryptField(r.rows[0]?.access_token_enc ?? null);
  if (!t) throw new UserError("That bank connection can’t be used anymore. Disconnect it and connect the bank again.");
  return t;
}

/** a Link token to connect a new bank, or (with a connection id) to sign in to it again */
export async function linkToken(base: Queryable, companyId: string, userId: string, connectionId: string | null, api: PlaidApi = livePlaid): Promise<string> {
  const accessToken = connectionId ? await tokenFor(base, companyId, uuid.parse(connectionId)) : undefined;
  try {
    return await api.linkToken({ userId, accessToken });
  } catch (e) {
    console.error(`plaid link token failed: ${(e as Error).message}`);
    throw new UserError("Couldn’t reach the bank connection service. Try again in a minute.");
  }
}

// ---------------------------------------------------------------------------
// connect
// ---------------------------------------------------------------------------

export const connectInput = z.object({
  publicToken: z.string().trim().min(1).max(200),
  institutionName: z.string().trim().min(1).max(100).catch("Your bank"),
  /** bring in lines from this date on (the bank may have less) */
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a start date"),
  accounts: z.array(z.object({
    externalId: z.string().trim().min(1).max(100),
    /** "new" = make a bank or card account for it; a uuid = feed an account you have; "skip" = leave it out */
    target: z.union([z.literal("new"), z.literal("skip"), uuid]),
  })).min(1).max(20),
}).refine((v) => v.accounts.some((a) => a.target !== "skip"), { message: "Choose at least one account to bring in", path: ["accounts"] });

const kindOf = (a: Pick<PlaidAccount, "type">): "credit_card" | "bank" | null => (a.type === "credit" ? "credit_card" : a.type === "depository" ? "bank" : null);

/**
 * Exchange the public token, save the access token, and map each chosen account to the books.
 * `db` runs as the person (RLS: they must be able to write the books); `base` writes the parts only
 * the server may (the connection and its token). Returns the new connection's id; sync it next.
 */
export async function connectBank(base: BaseDb, db: Db, companyId: string, raw: z.input<typeof connectInput>, today: string, api: PlaidApi = livePlaid): Promise<string> {
  const input = connectInput.parse(raw);
  const earliest = new Date(`${today}T00:00:00Z`);
  earliest.setUTCFullYear(earliest.getUTCFullYear() - 2);
  if (input.startDate > today) throw new UserError("Choose a start date that isn’t in the future", "startDate");
  if (input.startDate < earliest.toISOString().slice(0, 10)) throw new UserError("Banks share up to two years. Choose a later start date.", "startDate");

  let accessToken: string, itemId: string, plaidAccounts: PlaidAccount[];
  try {
    ({ accessToken, itemId } = await api.exchange(input.publicToken));
    plaidAccounts = await api.accounts(accessToken);
  } catch (e) {
    console.error(`plaid connect failed: ${(e as Error).message}`);
    throw new UserError("The bank connection didn’t finish. Nothing was saved; try connecting again.");
  }

  // only accounts Plaid says this item has, of a kind the books can take
  const chosen = input.accounts.filter((a) => a.target !== "skip").map((a) => {
    const p = plaidAccounts.find((x) => x.account_id === a.externalId);
    if (!p || !kindOf(p)) throw new UserError("One of those accounts isn’t a bank account or credit card the books can follow.", "accounts");
    return { ...a, plaid: p, kind: kindOf(p)! };
  });

  const existing = (await base.query<{ id: string; company_id: string }>(`select id, company_id from bank_connections where provider = 'plaid' and external_item_id = $1`, [itemId])).rows[0];
  if (existing) throw new UserError("That bank login is already connected.");

  const connectionId = (await base.transaction(async (tx) => {
    const c = await tx.query<{ id: string }>(
      `insert into bank_connections (company_id, provider, institution_name, external_item_id) values ($1,'plaid',$2,$3) returning id`,
      [companyId, input.institutionName, itemId],
    );
    await tx.query(`insert into bank_connection_secrets (connection_id, access_token_enc) values ($1,$2)`, [c.rows[0].id, encryptField(accessToken)]);
    return c.rows[0].id;
  }));

  try {
    await db.transaction(async (tx) => {
      for (const a of chosen) {
        let accountId: string;
        if (a.target === "new") {
          accountId = await createAccount(within(tx), companyId, {
            name: await freeName(tx, companyId, [input.institutionName, a.plaid.name, a.plaid.mask ? `··${a.plaid.mask}` : ""].filter(Boolean).join(" ").slice(0, 100)),
            accountType: a.kind,
            detailType: a.kind === "credit_card" ? "credit_card" : a.plaid.subtype === "savings" ? "savings" : "checking",
          });
        } else {
          const mine = (await tx.query<{ account_type: string; connection_id: string | null }>(
            `select a.account_type, b.connection_id from accounts a left join bank_accounts b on b.account_id = a.id where a.id = $1 and a.company_id = $2 and a.is_active`,
            [a.target, companyId],
          )).rows[0];
          if (!mine) throw new UserError("Choose an account from your books", "accounts");
          if (mine.account_type !== a.kind) throw new UserError(`${a.plaid.name} is a ${a.kind === "credit_card" ? "credit card" : "bank account"}: choose a ${a.kind === "credit_card" ? "credit card" : "bank"} account for it.`, "accounts");
          if (mine.connection_id) throw new UserError("One of those accounts already has a bank connection. Disconnect it first, or choose another.", "accounts");
          accountId = a.target;
        }
        // lines already brought in from statements stay; the feed starts the day after the last one
        const last = (await tx.query<{ d: string | null }>(
          `select max(f.posted_date)::text d from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id where b.account_id = $1`, [accountId],
        )).rows[0].d;
        const start = last && last >= input.startDate ? nextDay(last) : input.startDate;
        await tx.query(
          `insert into bank_accounts (company_id, account_id, name, connection_id, external_account_id, mask, history_start_date)
           values ($1,$2,$3,$4,$5,$6,$7)
           on conflict (account_id) do update set connection_id = excluded.connection_id, external_account_id = excluded.external_account_id,
             mask = excluded.mask, history_start_date = excluded.history_start_date`,
          [companyId, accountId, a.plaid.name.slice(0, 100), connectionId, a.plaid.account_id, a.plaid.mask, start],
        );
      }
    });
  } catch (e) {
    // the books said no (a role, a name, a closed period): undo the connection, at Plaid too
    await base.query(`delete from bank_connections where id = $1`, [connectionId]);
    await api.removeItem(accessToken).catch(() => {});
    throw e;
  }
  return connectionId;
}

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

async function freeName(tx: Queryable, companyId: string, name: string): Promise<string> {
  for (let i = 1; i < 50; i++) {
    const n = i === 1 ? name : `${name.slice(0, 95)} (${i})`;
    if (!(await tx.query(`select 1 from accounts where company_id = $1 and parent_id is null and name = $2`, [companyId, n])).rows.length) return n;
  }
  return `${name.slice(0, 80)} ${Date.now()}`;
}

// ---------------------------------------------------------------------------
// sync
// ---------------------------------------------------------------------------

export type SyncResult = { added: number; updated: number; removed: number; autoAdded: number } | { skipped: "busy" | "disconnected" | "needs_reauth" | "error" };

/** codes that mean the person has to sign in to their bank again through Link */
const REAUTH = new Set(["ITEM_LOGIN_REQUIRED", "PENDING_EXPIRATION", "PENDING_DISCONNECT", "INVALID_CREDENTIALS", "INVALID_MFA", "ITEM_LOCKED", "USER_SETUP_REQUIRED", "MFA_NOT_SUPPORTED", "NO_ACCOUNTS"]);

const cents = (amount: number) => -Math.round(amount * 100); // Plaid: + is money out. Ours: + is money in, on bank and card alike

/** pull what's new for one connection. Server only (base): runs from webhooks and cron too */
export async function syncConnection(base: BaseDb, connectionId: string, api: PlaidApi = livePlaid, squareApi?: SquareApi): Promise<SyncResult> {
  const provider = (await base.query<{ provider: string }>(`select provider from bank_connections where id = $1`, [connectionId])).rows[0]?.provider;
  if (provider === "square") return syncSquare(base, connectionId, squareApi);
  return base.transaction(async (tx) => {
    // one sync per connection at a time; a second one just steps aside
    const c = (await tx.query<{ id: string; company_id: string; status: string; sync_cursor: string | null; access_token_enc: string | null; home_currency: string }>(
      `select c.id, c.company_id, c.status, c.sync_cursor, s.access_token_enc, co.home_currency
         from bank_connections c join companies co on co.id = c.company_id left join bank_connection_secrets s on s.connection_id = c.id
        where c.id = $1 and c.provider = 'plaid' for update of c skip locked`,
      [connectionId],
    )).rows[0];
    if (!c) return { skipped: "busy" as const };
    if (c.status === "disconnected") return { skipped: "disconnected" as const };
    const token = decryptField(c.access_token_enc);
    if (!token) {
      await tx.query(`update bank_connections set status = 'error', error_code = 'TOKEN_UNREADABLE' where id = $1`, [c.id]);
      return { skipped: "error" as const };
    }

    // every page first, then write: if the data changes mid-way, Plaid says so and we start over
    let pages: SyncPage[] = [];
    for (let attempt = 0; ; attempt++) {
      pages = [];
      let cursor = c.sync_cursor;
      try {
        for (let i = 0; i < 200; i++) {
          const p = await api.sync(token, cursor);
          pages.push(p);
          cursor = p.next_cursor;
          if (!p.has_more) break;
        }
        break;
      } catch (e) {
        if (e instanceof PlaidError && e.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" && attempt < 3) continue;
        const code = e instanceof PlaidError ? e.code : "UNREACHABLE";
        const status = REAUTH.has(code) ? "needs_reauth" : "error";
        await tx.query(`update bank_connections set status = $2, error_code = $3 where id = $1`, [c.id, status, code]);
        console.error(`plaid sync ${c.id} failed: ${code}`);
        return { skipped: status as "needs_reauth" | "error" };
      }
    }

    const feeds = (await tx.query<{ id: string; external_account_id: string; history_start_date: string | null; account_type: string }>(
      `select b.id, b.external_account_id, b.history_start_date::text, a.account_type from bank_accounts b join accounts a on a.id = b.account_id where b.connection_id = $1`,
      [c.id],
    )).rows;
    const feedFor = new Map(feeds.map((f) => [f.external_account_id, f]));
    const usable = (t: PlaidTxn) => {
      const f = feedFor.get(t.account_id);
      if (!f || t.pending || cents(t.amount) === 0) return null;
      if (t.iso_currency_code && t.iso_currency_code.toUpperCase() !== c.home_currency.toUpperCase()) return null;
      if (f.history_start_date && t.date < f.history_start_date) return null;
      return f;
    };

    const newIds: string[] = [];
    let updated = 0, removed = 0;
    for (const p of pages) {
      for (const t of p.added) {
        const f = usable(t);
        if (!f) continue;
        const description = (t.name || t.merchant_name || "Bank transaction").slice(0, 500);
        const r = await tx.query<{ id: string }>(
          `insert into bank_feed_txns (company_id, bank_account_id, external_id, posted_date, amount_cents, description, payee_guess)
           values ($1,$2,$3,$4,$5,$6,$7) on conflict (bank_account_id, external_id) do nothing returning id`,
          [c.company_id, f.id, `plaid:${t.transaction_id}`, t.date, cents(t.amount), description, (t.merchant_name || guessPayee(description)).slice(0, 200)],
        );
        if (r.rows[0]) newIds.push(r.rows[0].id);
      }
      for (const t of p.modified) {
        const f = usable(t);
        if (!f) continue;
        // only lines still waiting for review change; a filed line keeps what was filed
        const r = await tx.query(
          `update bank_feed_txns set posted_date = $3, amount_cents = $4, description = $5 where bank_account_id = $1 and external_id = $2 and status = 'for_review' returning 1`,
          [f.id, `plaid:${t.transaction_id}`, t.date, cents(t.amount), (t.name || t.merchant_name || "Bank transaction").slice(0, 500)],
        );
        updated += r.rows.length;
      }
      for (const t of p.removed) {
        const r = await tx.query(
          `update bank_feed_txns set status = 'removed' where external_id = $2 and status = 'for_review'
             and bank_account_id in (select id from bank_accounts where connection_id = $1) returning 1`,
          [c.id, `plaid:${t.transaction_id}`],
        );
        removed += r.rows.length;
      }
    }

    // balances, as the bank reports them: money in the account, or owed on the card
    const balances = pages.flatMap((p) => p.accounts ?? []);
    for (const a of balances) {
      const f = feedFor.get(a.account_id);
      if (f && a.balances.current != null) {
        await tx.query(`update bank_accounts set bank_balance_cents = $2, bank_balance_at = now() where id = $1`, [f.id, Math.round(a.balances.current * 100)]);
      }
    }

    const autoAdded = await suggestNewLines(tx, c.company_id, newIds);
    // the cursor last: if anything above failed, the next sync fetches the same lines again
    await tx.query(
      `update bank_connections set sync_cursor = $2, last_synced_at = now(), status = 'ok', error_code = null where id = $1`,
      [c.id, pages.at(-1)?.next_cursor ?? c.sync_cursor],
    );
    return { added: newIds.length, updated, removed, autoAdded };
  });
}

/** a connection of this company, or a clear error (checked through the person's own db handle) */
export async function assertConnection(db: Queryable, companyId: string, connectionId: string) {
  const r = await db.query(`select 1 from bank_connections where id = $1 and company_id = $2`, [uuid.parse(connectionId), companyId]);
  if (!r.rows.length) throw new UserError("That bank connection wasn’t found.");
}

/** after signing in again through Link (update mode), the same item works again */
export async function reconnected(base: Queryable, companyId: string, connectionId: string) {
  await base.query(`update bank_connections set status = 'ok', error_code = null where id = $1 and company_id = $2`, [connectionId, companyId]);
}

/**
 * Stop the feed: remove the item at Plaid (so it stops reading the bank), forget the token, and
 * keep every line already brought in. The accounts stay, and can take statement uploads again.
 */
export async function disconnectBank(base: BaseDb, companyId: string, connectionId: string, api: PlaidApi = livePlaid, squareApi?: SquareApi) {
  const provider = (await base.query<{ provider: string }>(`select provider from bank_connections where id = $1 and company_id = $2`, [connectionId, companyId])).rows[0]?.provider;
  if (provider === "square") return disconnectSquare(base, companyId, connectionId, squareApi);
  const token = await tokenFor(base, companyId, connectionId).catch(() => null);
  if (token) {
    try {
      await api.removeItem(token);
    } catch (e) {
      // already gone at Plaid is fine; anything else, keep the connection so it can be tried again
      if (!(e instanceof PlaidError && (e.code === "ITEM_NOT_FOUND" || e.code === "INVALID_ACCESS_TOKEN"))) {
        console.error(`plaid item remove failed: ${(e as Error).message}`);
        throw new UserError("Couldn’t reach the bank connection service to disconnect. Try again in a minute.");
      }
    }
  }
  await base.query(`delete from bank_connections where id = $1 and company_id = $2`, [connectionId, companyId]);
}

/** for account deletion: every Plaid token of these companies, to remove at Plaid after the rows go */
export async function tokensOf(tx: Queryable, companyIds: string[]): Promise<string[]> {
  const r = await tx.query<{ access_token_enc: string }>(
    `select s.access_token_enc from bank_connection_secrets s join bank_connections c on c.id = s.connection_id where c.provider = 'plaid' and c.company_id = any($1::uuid[])`,
    [companyIds],
  );
  return r.rows.map((x) => decryptField(x.access_token_enc)).filter((t): t is string => !!t);
}

/** connections the daily job should sync: working ones not synced in the last 12 hours */
export async function staleConnections(base: Queryable, providers: string[] = ["plaid", "square"]): Promise<string[]> {
  const r = await base.query<{ id: string }>(
    `select id from bank_connections where status = 'ok' and provider = any($1::text[]) and (last_synced_at is null or last_synced_at < now() - interval '12 hours') order by last_synced_at nulls first limit 200`,
    [providers],
  );
  return r.rows.map((x) => x.id);
}

// ---------------------------------------------------------------------------
// webhook
// ---------------------------------------------------------------------------

type PlaidHook = { webhook_type?: string; webhook_code?: string; item_id?: string; error?: { error_code?: string } | null };

/**
 * After the signature is checked (verifyPlaidWebhook). Records the event, updates the connection's
 * status, and returns the connection to sync, if any (the route syncs it after answering Plaid).
 */
export async function handlePlaidWebhook(base: BaseDb, body: string): Promise<{ note: string; sync: string | null }> {
  let hook: PlaidHook;
  try {
    hook = JSON.parse(body);
  } catch {
    return { note: "ignored: not JSON", sync: null };
  }
  const eventId = createHash("sha256").update(body).digest("hex");
  await base.query(
    `insert into webhook_events (provider, external_event_id, payload, processed_at) values ('plaid', $1, $2, now()) on conflict (provider, external_event_id) do nothing`,
    [eventId, body],
  );
  if (!hook.item_id) return { note: "ignored: no item", sync: null };
  const c = (await base.query<{ id: string; status: string }>(`select id, status from bank_connections where provider = 'plaid' and external_item_id = $1`, [hook.item_id])).rows[0];
  if (!c) return { note: "ignored: unknown item", sync: null };
  const kind = `${hook.webhook_type}/${hook.webhook_code}`;
  const set = (status: string, code: string | null) => base.query(`update bank_connections set status = $2, error_code = $3 where id = $1`, [c.id, status, code]);

  switch (kind) {
    case "TRANSACTIONS/SYNC_UPDATES_AVAILABLE":
      return { note: "sync", sync: c.status === "ok" ? c.id : null };
    case "ITEM/ERROR": {
      const code = hook.error?.error_code ?? "ITEM_ERROR";
      await set(REAUTH.has(code) ? "needs_reauth" : "error", code);
      return { note: `item ${code}`, sync: null };
    }
    case "ITEM/PENDING_EXPIRATION":
    case "ITEM/PENDING_DISCONNECT":
      await set("needs_reauth", hook.webhook_code!);
      return { note: "needs reauth", sync: null };
    case "ITEM/USER_PERMISSION_REVOKED":
    case "ITEM/USER_ACCOUNT_REVOKED":
      await set("disconnected", hook.webhook_code!);
      return { note: "revoked at the bank", sync: null };
    case "ITEM/LOGIN_REPAIRED":
      await set("ok", null);
      return { note: "repaired", sync: c.id };
    default:
      return { note: `ignored ${kind}`, sync: null };
  }
}
