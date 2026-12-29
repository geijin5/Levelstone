import { z } from "zod";
import type { BaseDb, Db, Queryable } from "@/lib/db/core";
import { decryptField, encryptField } from "@/lib/crypto/secrets";
import { square as liveSquare, SquareError, type Money, type SquareApi, type SquareTokens } from "@/lib/banking/square";
import { createAccount } from "./accounting";
import { suggestNewLines } from "./banking";
import { UserError } from "./lists";

/**
 * A Square account as a feed (provider 'square' in bank_connections).
 *
 * Square holds the money from card sales before paying it out, so the feed goes into its own
 * bank-type account in the books ("Square"), the way a payment processor's balance works:
 *   card sale        + the full amount (with tip)          square:pay:<id>
 *   Square's fee     − the fee on that sale                square:fee:<id>
 *   refund           − the amount given back               square:ref:<id>
 *   fee on a refund  ± any fee change on the refund         square:reffee:<id>
 *   payout           − what Square sent to the bank        square:po:<id>
 * Payouts are then matched as a transfer to the bank account they land in, so nothing counts twice.
 * Cash and "other" payments recorded in Square never reach the Square balance, so they're left out.
 *
 * Each sync reads from the last one minus a week, because Square adds fees a little after the
 * sale; the external ids make re-reading harmless.
 */

const uuid = z.string().uuid();
const within = (tx: Queryable): Pick<Db, "transaction"> => ({ transaction: (fn) => fn(tx) });
const LOOKBACK_MS = 7 * 86_400_000;

export const squareStart = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a start date"),
  /** "new" = make a Square account in the books; a uuid = feed a bank account you already have */
  target: z.union([z.literal("new"), uuid]).default("new"),
  connectionId: uuid.nullable().default(null),
});
export type SquareStart = z.infer<typeof squareStart>;

const saveTokens = (t: SquareTokens) => encryptField(JSON.stringify(t));
function readTokens(enc: string | null): SquareTokens | null {
  const s = decryptField(enc);
  if (!s) return null;
  try { return JSON.parse(s) as SquareTokens; } catch { return null; }
}

/** checks the start date the person chose, before sending them to Square */
export function checkStart(raw: unknown, today: string): SquareStart {
  const s = squareStart.parse(raw);
  const earliest = new Date(`${today}T00:00:00Z`);
  earliest.setUTCFullYear(earliest.getUTCFullYear() - 2);
  if (s.startDate > today) throw new UserError("Choose a start date that isn’t in the future", "startDate");
  if (s.startDate < earliest.toISOString().slice(0, 10)) throw new UserError("Choose a start date within the last two years", "startDate");
  return s;
}

/**
 * After Square sends the person back with a code: save the tokens and make (or reuse) the account
 * the feed goes into. With start.connectionId it's a sign-in again, for the same Square account.
 */
export async function connectSquare(base: BaseDb, db: Db, companyId: string, code: string, start: SquareStart, api: SquareApi = liveSquare): Promise<string> {
  let t: SquareTokens & { merchantId: string }, merchant: { name: string; currency: string | null };
  try {
    t = await api.exchange(code);
    merchant = await api.merchant(t.access);
  } catch (e) {
    console.error(`square connect failed: ${(e as Error).message}`);
    throw new UserError("Square didn’t finish connecting. Nothing was saved; try again.", "failed");
  }
  const home = (await base.query<{ home_currency: string }>(`select home_currency from companies where id = $1`, [companyId])).rows[0]?.home_currency;
  if (merchant.currency && home && merchant.currency.toUpperCase() !== home.toUpperCase()) {
    await api.revoke(t.access).catch(() => {});
    throw new UserError(`That Square account works in ${merchant.currency}, and these books are in ${home}.`, "currency");
  }

  const existing = (await base.query<{ id: string; company_id: string }>(`select id, company_id from bank_connections where provider = 'square' and external_item_id = $1`, [t.merchantId])).rows[0];
  if (start.connectionId) {
    // signing in again: it has to be the same Square account
    if (!existing || existing.id !== start.connectionId || existing.company_id !== companyId) {
      await api.revoke(t.access).catch(() => {});
      throw new UserError("That’s a different Square account from the one connected here. Sign in with the same one, or disconnect it and connect the other.", "other_account");
    }
    await base.query(`update bank_connection_secrets set access_token_enc = $2, updated_at = now() where connection_id = $1`, [existing.id, saveTokens(t)]);
    // a new sign-in carries the permissions asked for now (customers for rewards, items for stock)
    await base.query(`update bank_connections set status = 'ok', error_code = null, orders_error = null, customers_error = null, rewards_field_at = null where id = $1`, [existing.id]);
    return existing.id;
  }
  if (existing) {
    await api.revoke(t.access).catch(() => {});
    throw new UserError("That Square account is already connected.", "already");
  }

  const connectionId = await base.transaction(async (tx) => {
    const c = await tx.query<{ id: string }>(
      `insert into bank_connections (company_id, provider, institution_name, external_item_id) values ($1,'square',$2,$3) returning id`,
      [companyId, `Square: ${merchant.name}`.slice(0, 100), t.merchantId],
    );
    await tx.query(`insert into bank_connection_secrets (connection_id, access_token_enc) values ($1,$2)`, [c.rows[0].id, saveTokens(t)]);
    return c.rows[0].id;
  });

  try {
    await db.transaction(async (tx) => {
      let accountId: string;
      if (start.target === "new") {
        accountId = await createAccount(within(tx), companyId, { name: await freeName(tx, companyId, "Square"), accountType: "bank", detailType: "checking", description: "Money from card sales that Square holds until it pays out" });
      } else {
        const mine = (await tx.query<{ account_type: string; connection_id: string | null }>(
          `select a.account_type, b.connection_id from accounts a left join bank_accounts b on b.account_id = a.id where a.id = $1 and a.company_id = $2 and a.is_active`,
          [start.target, companyId],
        )).rows[0];
        if (!mine) throw new UserError("Choose an account from your books", "target");
        if (mine.account_type !== "bank") throw new UserError("Square’s balance goes into a bank-type account. Choose one, or let Levelstone make one.", "target");
        if (mine.connection_id) throw new UserError("That account already has a connection. Disconnect it first, or choose another.", "target");
        accountId = start.target;
      }
      const last = (await tx.query<{ d: string | null }>(
        `select max(f.posted_date)::text d from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id where b.account_id = $1`, [accountId],
      )).rows[0].d;
      const from = last && last >= start.startDate ? nextDay(last) : start.startDate;
      await tx.query(
        `insert into bank_accounts (company_id, account_id, name, connection_id, external_account_id, mask, history_start_date)
         values ($1,$2,$3,$4,$5,null,$6)
         on conflict (account_id) do update set connection_id = excluded.connection_id, external_account_id = excluded.external_account_id,
           mask = null, history_start_date = excluded.history_start_date`,
        [companyId, accountId, `Square: ${merchant.name}`.slice(0, 100), connectionId, t.merchantId, from],
      );
    });
  } catch (e) {
    await base.query(`delete from bank_connections where id = $1`, [connectionId]);
    await api.revoke(t.access).catch(() => {});
    throw e;
  }
  return connectionId;
}

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

async function freeName(tx: Queryable, companyId: string, name: string): Promise<string> {
  for (let i = 1; i < 50; i++) {
    const n = i === 1 ? name : `${name} (${i})`;
    if (!(await tx.query(`select 1 from accounts where company_id = $1 and parent_id is null and name = $2`, [companyId, n])).rows.length) return n;
  }
  return `${name} ${Date.now()}`;
}

/** a fresh access token, refreshed when it's within two days of running out */
export async function liveToken(tx: Queryable, connectionId: string, enc: string | null, api: Pick<SquareApi, "refresh">): Promise<string> {
  const t = readTokens(enc);
  if (!t) throw new SquareError("TOKEN_UNREADABLE", "the saved Square token can’t be read", 0);
  if (t.refresh && t.expiresAt && Date.parse(t.expiresAt) - Date.now() < 2 * 86_400_000) {
    const next = await api.refresh(t.refresh);
    await tx.query(`update bank_connection_secrets set access_token_enc = $2, updated_at = now() where connection_id = $1`, [connectionId, saveTokens(next)]);
    return next.access;
  }
  return t.access;
}

/** payouts whose contents are read from Square in one sync */
const PAYOUTS_PER_SYNC = 40;
type Line = { id: string; date: string; cents: number; description: string; loc: string };
const sum = (fees: { amount_money?: Money }[] | undefined) => (fees ?? []).reduce((n, f) => n + (f.amount_money?.amount ?? 0), 0);
const card = (p: { card_details?: { card?: { card_brand?: string; last_4?: string } } }) => {
  const c = p.card_details?.card;
  if (!c?.last_4) return "";
  const brand = (c.card_brand ?? "").replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (x) => x.toUpperCase());
  return ` · ${brand ? `${brand} ` : ""}··${c.last_4}`;
};

export type SquareSyncResult = { added: number; updated: number; removed: number; autoAdded: number } | { skipped: "busy" | "disconnected" | "needs_reauth" | "error" };

/** pull what's new for one Square connection. Server only */
export async function syncSquare(base: BaseDb, connectionId: string, api: SquareApi = liveSquare, now = new Date()): Promise<SquareSyncResult> {
  return base.transaction(async (tx) => {
    const c = (await tx.query<{ id: string; company_id: string; status: string; sync_cursor: string | null; access_token_enc: string | null; home_currency: string; timezone: string; location_map: Record<string, string | null> }>(
      `select c.id, c.company_id, c.status, c.sync_cursor, s.access_token_enc, co.home_currency, co.timezone, c.location_map
         from bank_connections c join companies co on co.id = c.company_id left join bank_connection_secrets s on s.connection_id = c.id
        where c.id = $1 and c.provider = 'square' for update of c skip locked`,
      [connectionId],
    )).rows[0];
    if (!c) return { skipped: "busy" as const };
    if (c.status === "disconnected") return { skipped: "disconnected" as const };
    const feed = (await tx.query<{ id: string; history_start_date: string | null }>(
      `select id, history_start_date::text from bank_accounts where connection_id = $1 limit 1`, [c.id],
    )).rows[0];
    if (!feed) return { skipped: "error" as const };

    const start = feed.history_start_date ?? now.toISOString().slice(0, 10);
    // a day early, so a sale made late in the evening where the business is isn't missed
    const fromStart = Date.parse(`${start}T00:00:00Z`) - 86_400_000;
    const begin = new Date(c.sync_cursor ? Math.max(fromStart, Date.parse(c.sync_cursor) - LOOKBACK_MS) : fromStart).toISOString();
    const end = now.toISOString();
    const localDate = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: c.timezone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
    const home = c.home_currency.toUpperCase();
    const mine = (m?: Money) => !!m && m.currency?.toUpperCase() === home;

    const lines: Line[] = [];
    const names: Record<string, string> = {};
    /** payout line id → the feed line ids it paid out, the net of anything else in it, and how much of that Square kept for a loan */
    const contents = new Map<string, { ids: string[]; other: number; loan: number }>();
    try {
      const token = await liveToken(tx, c.id, c.access_token_enc, api);
      for (const { id: loc, name } of await api.locations(token)) {
        names[loc] = name;
        for (const p of await api.payments(token, loc, begin, end)) {
          // only card and wallet money sits at Square; cash and "other" never pass through it
          if (p.status !== "COMPLETED" || p.source_type === "CASH" || p.source_type === "EXTERNAL") continue;
          const gross = p.total_money ?? p.amount_money;
          if (!mine(gross) || !gross!.amount) continue;
          const date = localDate(p.created_at);
          const what = `Square sale${p.receipt_number ? ` #${p.receipt_number}` : ""}${card(p)}${p.note ? ` · ${p.note}` : ""}`;
          lines.push({ id: `square:pay:${p.id}`, date, cents: gross!.amount, description: what, loc });
          const fee = sum(p.processing_fee);
          if (fee) lines.push({ id: `square:fee:${p.id}`, date, cents: -fee, description: `Square processing fee${p.receipt_number ? ` on sale #${p.receipt_number}` : ""}`, loc });
        }
        for (const r of await api.refunds(token, loc, begin, end)) {
          if (r.status !== "COMPLETED" || !mine(r.amount_money) || !r.amount_money!.amount) continue;
          const date = localDate(r.created_at);
          lines.push({ id: `square:ref:${r.id}`, date, cents: -r.amount_money!.amount, description: "Square refund to a customer", loc });
          const fee = sum(r.processing_fee);
          if (fee) lines.push({ id: `square:reffee:${r.id}`, date, cents: -fee, description: fee < 0 ? "Square fee returned on a refund" : "Square fee on a refund", loc });
        }
        for (const po of await api.payouts(token, loc, begin, end)) {
          if (po.status !== "PAID" || !mine(po.amount_money) || !po.amount_money!.amount) continue;
          lines.push({ id: `square:po:${po.id}`, date: po.arrival_date ?? localDate(po.created_at), cents: -po.amount_money!.amount, description: `Square payout to your bank${names[loc] && Object.keys(names).length > 1 ? ` · ${names[loc]}` : ""}`, loc });
        }
      }
      // what each new payout paid out, read once per payout; a few at a time so a long history
      // doesn't hold one sync up. If Square won't list them, the payout still comes in.
      const pos = lines.filter((l) => l.id.startsWith("square:po:")).map((l) => l.id);
      const read = new Set((await tx.query<{ external_id: string }>(
        `select external_id from bank_feed_txns where bank_account_id = $1 and external_id = any($2::text[]) and payout_loan_cents is not null`, [feed.id, pos],
      )).rows.map((r) => r.external_id));
      // then older ones not read yet, or read before loan repayments were noted
      const older = (await tx.query<{ external_id: string }>(
        `select external_id from bank_feed_txns where bank_account_id = $1 and external_id like 'square:po:%' and payout_loan_cents is null and not external_id = any($2::text[]) and status <> 'removed'
          order by posted_date desc limit $3`, [feed.id, pos, PAYOUTS_PER_SYNC],
      )).rows.map((r) => r.external_id);
      for (const id of [...pos.filter((p) => !read.has(p)), ...older].slice(0, PAYOUTS_PER_SYNC)) {
        try {
          const ids: string[] = [];
          let other = 0, loan = 0;
          for (const e of await api.payoutEntries(token, id.slice("square:po:".length))) {
            const pay = e.type_charge_details?.payment_id, ref = e.type_refund_details?.refund_id;
            if (e.type === "CHARGE" && pay) ids.push(`square:pay:${pay}`, `square:fee:${pay}`);
            else if (e.type === "REFUND" && ref) ids.push(`square:ref:${ref}`, `square:reffee:${ref}`);
            else {
              const net = e.net_amount_money && mine(e.net_amount_money) ? e.net_amount_money.amount : 0;
              other += net;
              // repayments come out (negative); Square gives some back when a sale is refunded
              if (e.type === "SQUARE_CAPITAL_PAYMENT" || e.type === "SQUARE_CAPITAL_REVERSED_PAYMENT") loan -= net;
            }
          }
          contents.set(id, { ids, other, loan });
        } catch (e) {
          if (e instanceof SquareError && e.reauth) throw e;
          console.error(`square payout entries ${id} not read: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      const err = e instanceof SquareError ? e : new SquareError("UNREACHABLE", (e as Error).message, 0);
      const status = err.reauth ? "needs_reauth" : "error";
      await tx.query(`update bank_connections set status = $2, error_code = $3 where id = $1`, [c.id, status, err.code.slice(0, 60)]);
      console.error(`square sync ${c.id} failed: ${err.code} ${err.message}`);
      return { skipped: status as "needs_reauth" | "error" };
    }

    const newIds: string[] = [];
    for (const l of lines) {
      if (l.date < start) continue;
      // a line read again (the week's look-back, or reading the history again) only picks up its
      // Square location if it had none; nothing else about it changes
      const r = await tx.query<{ id: string; inserted: boolean }>(
        `insert into bank_feed_txns (company_id, bank_account_id, external_id, posted_date, amount_cents, description, payee_guess, source_location, location_id)
         values ($1,$2,$3,$4,$5,$6,'Square',$7,$8)
         on conflict (bank_account_id, external_id) do update set source_location = excluded.source_location,
                location_id = coalesce(bank_feed_txns.location_id, excluded.location_id)
          where bank_feed_txns.source_location is null
         returning id, (xmax = 0) as inserted`,
        [c.company_id, feed.id, l.id, l.date, l.cents, l.description.slice(0, 500), l.loc, (c.location_map ?? {})[l.loc] ?? null],
      );
      if (r.rows[0]?.inserted) newIds.push(r.rows[0].id);
    }
    for (const [po, { ids, other, loan }] of contents) {
      await tx.query(`update bank_feed_txns set square_payout = $2 where bank_account_id = $1 and external_id = any($3::text[])`, [feed.id, po, ids]);
      await tx.query(`update bank_feed_txns set payout_read_at = now(), payout_other_cents = $3, payout_loan_cents = $4 where bank_account_id = $1 and external_id = $2`, [feed.id, po, other, loan]);
    }
    const autoAdded = await suggestNewLines(tx, c.company_id, newIds);
    await tx.query(`update bank_connections set sync_cursor = $2, last_synced_at = now(), status = 'ok', error_code = null, location_names = $3::jsonb where id = $1`, [c.id, end, JSON.stringify(names)]);
    return { added: newIds.length, updated: 0, removed: 0, autoAdded };
  });
}

/** stop the feed: give the access back at Square, keep every line already brought in */
export async function disconnectSquare(base: BaseDb, companyId: string, connectionId: string, api: SquareApi = liveSquare) {
  const r = await base.query<{ access_token_enc: string | null }>(
    `select s.access_token_enc from bank_connections c left join bank_connection_secrets s on s.connection_id = c.id where c.id = $1 and c.company_id = $2 and c.provider = 'square'`,
    [connectionId, companyId],
  );
  const t = readTokens(r.rows[0]?.access_token_enc ?? null);
  if (t) {
    try {
      await api.revoke(t.access);
    } catch (e) {
      // already revoked or expired is fine; Square unreachable means try again later
      if (!(e instanceof SquareError) || e.status === 0 || e.status >= 500) {
        console.error(`square revoke failed: ${(e as Error).message}`);
        throw new UserError("Couldn’t reach Square to disconnect. Try again in a minute.");
      }
    }
  }
  await base.query(`delete from bank_connections where id = $1 and company_id = $2`, [connectionId, companyId]);
}

/** for account deletion: the Square tokens of these companies, to give back after the rows go */
export async function squareTokensOf(tx: Queryable, companyIds: string[]): Promise<string[]> {
  const r = await tx.query<{ access_token_enc: string }>(
    `select s.access_token_enc from bank_connection_secrets s join bank_connections c on c.id = s.connection_id where c.provider = 'square' and c.company_id = any($1::uuid[])`,
    [companyIds],
  );
  return r.rows.map((x) => readTokens(x.access_token_enc)?.access).filter((t): t is string => !!t);
}
