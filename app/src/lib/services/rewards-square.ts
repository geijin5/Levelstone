import "server-only";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { SquareError, squareCustomers, type SquareCustomer, type SquareCustomersApi } from "@/lib/banking/square";
import { normalizePhone } from "@/lib/phone";
import { companyToday } from "./company";
import { liveToken } from "./square-feed";
import { randomBytes } from "node:crypto";
import { birthdayWindow, sendCardEmail } from "./rewards";
import type { Transport } from "@/lib/email/transport";

/**
 * The rewards club on the Square register. Each member is matched to a Square customer (by phone,
 * then email) or added as one, and their rewards are written in a "Rewards" field on that customer's
 * profile, which the register shows once the customer is on the sale. Square sales with a member on
 * them add a punch; a discount named like "Rewards" uses their free treat, one named like "Birthday"
 * their birthday treat. Each sale counts once, and only sales after the member joined.
 */

export type RewardsSquareResult = { linked: number; created: number; joined: number; written: number; punches: number; treats: number } | { skipped: "off" | "disconnected" | "needs_scopes" | "error"; message?: string };
const PER_RUN = 60;

type Prog = { punches_needed: number; reward: string; birthday_enabled: boolean; birthday_reward: string; timezone: string; business?: string; auto_since?: number | null };
type M = { id: string; name: string; email: string | null; phone: string | null; punches: number; free_waiting: number; birth_month: number | null; birth_day: number | null; birthday_used_year: number | null; square_customer_id: string | null; square_status: string | null; joined: number };
const COLS = `id, name, email, phone, punches, free_waiting, birth_month, birth_day, birthday_used_year, square_customer_id, square_status, extract(epoch from created_at)::float8 as joined`;

const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
export const TREAT_GROUP = "Rewards: treat ready";
/** a free treat or birthday treat is waiting */
export function treatReady(m: Pick<M, "free_waiting" | "birth_month" | "birth_day" | "birthday_used_year">, p: Prog, today: string): boolean {
  if (m.free_waiting > 0) return true;
  const w = p.birthday_enabled ? birthdayWindow(today, m.birth_month, m.birth_day) : null;
  return !!w && m.birthday_used_year !== w.year;
}
/** what the register shows, e.g. "6 of 9 punches · 1 free treat ready (a free single scoop)" */
export function rewardsText(m: Pick<M, "punches" | "free_waiting" | "birth_month" | "birth_day" | "birthday_used_year">, p: Prog, today: string): string {
  const parts = [`${m.punches} of ${p.punches_needed} punches`];
  if (m.free_waiting > 0) parts.push(`${m.free_waiting} free treat${m.free_waiting === 1 ? "" : "s"} ready (${p.reward}): add the Rewards discount`);
  const w = p.birthday_enabled ? birthdayWindow(today, m.birth_month, m.birth_day) : null;
  if (w && m.birthday_used_year !== w.year) parts.push(`birthday treat ready until ${shortDate(w.to)} (${p.birthday_reward}): add the Birthday discount`);
  return parts.join(" · ");
}

type Conn = { id: string; company_id: string; status: string; access_token_enc: string | null; rewards_field_at: string | null; rewards_group_id: string | null };

async function scopesMissing(base: Queryable, id: string, e: unknown): Promise<RewardsSquareResult> {
  const err = e instanceof SquareError ? e : new SquareError("UNREACHABLE", (e as Error).message, 0);
  const scopes = err.code === "INSUFFICIENT_SCOPES" || err.status === 403;
  await base.query(`update bank_connections set customers_error = $2 where id = $1`, [id, scopes ? "scopes" : err.code.slice(0, 60)]);
  if (!scopes) console.error(`square rewards ${id}: ${err.code} ${err.message}`);
  return { skipped: scopes ? "needs_scopes" : "error", message: err.message };
}

/** links, writes and reads sales for one Square connection. `only`: just these members (after a change at the counter) */
export async function syncRewardsSquare(base: BaseDb, connectionId: string, opts: { api?: SquareCustomersApi; now?: Date; only?: string[]; transport?: Transport; backoffMs?: number[] } = {}): Promise<RewardsSquareResult> {
  const api = opts.api ?? squareCustomers, now = opts.now ?? new Date();
  const c = (await base.query<Conn>(
    `select c.id, c.company_id, c.status, s.access_token_enc, c.rewards_field_at::text, c.rewards_group_id from bank_connections c left join bank_connection_secrets s on s.connection_id = c.id
      where c.id = $1 and c.provider = 'square'`, [connectionId])).rows[0];
  if (!c || c.status === "disconnected") return { skipped: "disconnected" };
  const p = (await base.query<Prog>(
    `select p.punches_needed, p.reward, p.birthday_enabled, p.birthday_reward, co.timezone, co.name as business,
            case when p.square_auto_join then extract(epoch from p.square_auto_join_since)::float8 end as auto_since from rewards_programs p join companies co on co.id = p.company_id
      where p.company_id = $1 and p.enabled and p.square_enabled`, [c.company_id])).rows[0];
  if (!p) return { skipped: "off" };
  const today = companyToday({ timezone: p.timezone }, now);
  const out = { linked: 0, created: 0, joined: 0, written: 0, punches: 0, treats: 0 };
  let token: string;
  try {
    token = await liveToken(base, c.id, c.access_token_enc, api);
    if (!c.rewards_field_at) {
      await api.defineRewardsField(token);
      await base.query(`update bank_connections set rewards_field_at = now() where id = $1`, [c.id]);
    }
  } catch (e) {
    return scopesMissing(base, c.id, e);
  }

  try {
    // 1. sales with a customer on them
    if (!opts.only) {
      const sales = (await base.query<{ order_id: string; customer_id: string; location_id: string | null; closed_at: string; at: number; total_cents: string; discounts: string[] }>(
        `select order_id, customer_id, location_id, to_char(closed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as closed_at, extract(epoch from closed_at)::float8 as at, total_cents::text, discounts from square_order_customers
          where company_id = $1 and connection_id = $2 and done_at is null order by closed_at limit 200`, [c.company_id, c.id])).rows;
      const seen = new Map<string, SquareCustomer | null>();
      for (const s of sales) {
        let m = (await base.query<M>(`select ${COLS} from rewards_members where company_id = $1 and square_customer_id = $2`, [c.company_id, s.customer_id])).rows[0];
        if (!m) {
          // someone the cashier added in Square: theirs if the phone or email matches a member
          if (!seen.has(s.customer_id)) seen.set(s.customer_id, await api.get(token, s.customer_id));
          const sq = seen.get(s.customer_id);
          const phone = normalizePhone(sq?.phone_number), email = sq?.email_address?.trim().toLowerCase() || null;
          if (sq && (phone || email)) {
            m = (await base.query<M>(
              `update rewards_members set square_customer_id = $2, square_status = null
                where id = (select id from rewards_members where company_id = $1 and square_customer_id is null and (phone = $3 or lower(email) = $4) order by (phone = $3) desc nulls last limit 1)
                returning ${COLS}`, [c.company_id, s.customer_id, phone, email])).rows[0];
            if (m) out.linked++;
            // nobody has this number or email yet: they join the club, from this sale on (when switched on)
            else if (p.auto_since != null && s.at >= p.auto_since
              && !(await base.query(`select 1 from rewards_members where company_id = $1 and (phone = $2 or lower(email) = $3)`, [c.company_id, phone, email])).rows.length) {
              const name = [sq.given_name, sq.family_name].filter(Boolean).join(" ").trim().slice(0, 80) || "Square customer";
              const code = randomBytes(18).toString("base64url");
              m = (await base.query<M>(
                `insert into rewards_members (company_id, card_code, name, email, phone, square_customer_id, location_id, created_at)
                 values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning ${COLS}`, [c.company_id, code, name, email, phone, s.customer_id, s.location_id, s.closed_at])).rows[0];
              if (m) {
                await base.query(`insert into rewards_events (company_id, member_id, kind, qty, location_id, created_at) values ($1,$2,'joined',0,$3,$4)`, [c.company_id, m.id, s.location_id, s.closed_at]);
                out.joined++;
                if (email) await sendCardEmail(base, c.company_id, p.business ?? "", email, name, code, true, { transport: opts.transport, backoffMs: opts.backoffMs }).catch((e: Error) => console.error(`rewards card email: ${e.message}`));
              }
            }
          }
        }
        if (m && m.joined <= s.at) {
          const r = await applySale(base, c.company_id, m.id, s, p);
          out.punches += r.punches; out.treats += r.treats;
        }
        await base.query(`update square_order_customers set done_at = now() where company_id = $1 and order_id = $2`, [c.company_id, s.order_id]);
      }
    }

    // 2. members not yet in Square: found by phone, then email, or added
    const unlinked = (await base.query<M>(
      `select ${COLS} from rewards_members where company_id = $1 and square_customer_id is null and ($2::uuid[] is null or id = any($2::uuid[]))
        order by created_at limit $3`, [c.company_id, opts.only ?? null, PER_RUN])).rows;
    for (const m of unlinked) {
      let sq = m.phone ? await api.findByPhone(token, m.phone) : null;
      if (!sq && m.email) sq = await api.findByEmail(token, m.email);
      let created = false;
      if (!sq) {
        const [first, ...rest] = m.name.trim().split(/\s+/);
        sq = await api.create(token, { givenName: first, familyName: rest.join(" ") || null, email: m.email, phone: m.phone, referenceId: m.id, idempotencyKey: `levelstone-rewards-${m.id}` });
        created = true;
      }
      const ok = (await base.query(
        `update rewards_members set square_customer_id = $3, square_status = null where id = $1 and company_id = $2 and square_customer_id is null
            and not exists (select 1 from rewards_members x where x.company_id = $2 and x.square_customer_id = $3) returning id`, [m.id, c.company_id, sq.id])).rows.length;
      if (ok) { if (created) out.created++; else out.linked++; }
    }

    // 3. write the rewards on each profile whose text has changed (a birthday window opening counts)
    const linked = (await base.query<M>(
      `select ${COLS} from rewards_members where company_id = $1 and square_customer_id is not null and ($2::uuid[] is null or id = any($2::uuid[]))
        order by square_synced_at nulls first limit $3`, [c.company_id, opts.only ?? null, opts.only ? PER_RUN : 1000])).rows;
    let writes = 0, groupId: string | null = null;
    for (const m of linked) {
      const text = rewardsText(m, p, today);
      if (text === m.square_status) continue;
      if (writes++ >= PER_RUN) break;
      try {
        await api.setRewards(token, m.square_customer_id!, text);
        // Square keeps that field out of sight, so the note and a group carry it where staff look
        await api.setNoteLine(token, m.square_customer_id!, text);
        groupId ??= c.rewards_group_id ?? await api.group(token, TREAT_GROUP);
        if (groupId !== c.rewards_group_id) { await base.query(`update bank_connections set rewards_group_id = $2 where id = $1`, [c.id, groupId]); c.rewards_group_id = groupId; }
        await api.setInGroup(token, m.square_customer_id!, groupId, treatReady(m, p, today));
        await base.query(`update rewards_members set square_status = $2, square_synced_at = now() where id = $1`, [m.id, text]);
        out.written++;
      } catch (e) {
        // the customer was deleted in Square: find or add them again next time
        if (e instanceof SquareError && e.status === 404) await base.query(`update rewards_members set square_customer_id = null, square_status = null where id = $1`, [m.id]);
        else throw e;
      }
    }
  } catch (e) {
    return scopesMissing(base, c.id, e);
  }
  await base.query(`update bank_connections set customers_error = null where id = $1 and customers_error is not null`, [c.id]);
  return out;
}

/** one sale: the treats its discounts give, then a punch if anything was paid. Each once, by the sale's id */
async function applySale(base: BaseDb, companyId: string, memberId: string, s: { order_id: string; location_id: string | null; closed_at: string; total_cents: string; discounts: string[] }, p: Prog): Promise<{ punches: number; treats: number }> {
  return base.transaction(async (tx) => {
    const m = (await tx.query<M>(`select ${COLS} from rewards_members where id = $1 for update`, [memberId])).rows[0];
    let punches = m.punches, free = m.free_waiting, bday = m.birthday_used_year, nPunch = 0, nTreat = 0;
    const log = async (kind: string, ref: string, before: { punches: number; free: number; bday: number | null }) => (await tx.query(
      `insert into rewards_events (company_id, member_id, kind, qty, location_id, created_at, before_punches, before_free, before_birthday_year, external_ref)
       values ($1,$2,$3,1,$4,$5,$6,$7,$8,$9) on conflict (company_id, external_ref) where external_ref is not null do nothing returning id`,
      [companyId, memberId, kind, s.location_id, s.closed_at, before.punches, before.free, before.bday, `square:${s.order_id}:${kind}`])).rows.length > 0;
    const names = s.discounts.map((d) => d.toLowerCase());
    const day = companyToday({ timezone: p.timezone }, new Date(s.closed_at));
    if (names.some((d) => d.includes("birthday"))) {
      const w = p.birthday_enabled ? birthdayWindow(day, m.birth_month, m.birth_day) : null;
      if (w && bday !== w.year && await log("birthday_used", s.order_id, { punches, free, bday })) { bday = w.year; nTreat++; }
    }
    if (names.some((d) => d.includes("reward")) && free > 0 && await log("free_used", s.order_id, { punches, free, bday })) { free--; nTreat++; }
    if (Number(s.total_cents) > 0 && await log("punch", s.order_id, { punches, free, bday })) {
      const total = punches + 1;
      free += Math.floor(total / p.punches_needed);
      punches = total % p.punches_needed;
      nPunch++;
    }
    if (nPunch || nTreat)
      await tx.query(`update rewards_members set punches = $2, free_waiting = $3, birthday_used_year = $4, last_visit_at = greatest(coalesce(last_visit_at, $5::timestamptz), $5::timestamptz) where id = $1`,
        [memberId, punches, free, bday, s.closed_at]);
    return { punches: nPunch, treats: nTreat };
  });
}

/** every company with the rewards club on Square: from the quick job */
export async function syncAllRewardsSquare(base: BaseDb, opts: { api?: SquareCustomersApi; now?: Date; companyId?: string; transport?: Transport; backoffMs?: number[] } = {}): Promise<{ written: number; punches: number; failures: number }> {
  const conns = (await base.query<{ id: string }>(
    `select distinct on (c.company_id) c.id from bank_connections c join rewards_programs p on p.company_id = c.company_id and p.enabled and p.square_enabled
      where c.provider = 'square' and c.status <> 'disconnected' and c.customers_error is distinct from 'scopes' and ($1::uuid is null or c.company_id = $1::uuid)
      order by c.company_id, c.created_at`, [opts.companyId ?? null])).rows;
  let written = 0, punches = 0, failures = 0;
  for (const c of conns) {
    const r = await syncRewardsSquare(base, c.id, opts).catch((e: Error) => { console.error(`square rewards ${c.id}: ${e.message}`); return { skipped: "error" as const }; });
    if ("written" in r) { written += r.written; punches += r.punches; } else if (r.skipped !== "off") failures++;
  }
  return { written, punches, failures };
}

/** after a change at the counter: that member's profile, straight away. Never throws */
export async function pushMemberToSquare(base: BaseDb, companyId: string, memberId: string, api?: SquareCustomersApi): Promise<void> {
  try {
    const c = (await base.query<{ id: string }>(
      `select c.id from bank_connections c where c.company_id = $1 and c.provider = 'square' and c.status <> 'disconnected' and c.customers_error is distinct from 'scopes'
        order by c.created_at limit 1`, [companyId])).rows[0];
    if (c) await syncRewardsSquare(base, c.id, { api, only: [memberId] });
  } catch (e) {
    console.error(`square rewards push ${memberId}: ${(e as Error).message}`);
  }
}

export type RewardsSquareState = { connection: { id: string; name: string; needs_sign_in: boolean; error: string | null } | null; on: boolean; auto_join: boolean; members: number; linked: number; with_phone: number };
export async function rewardsSquareState(db: Queryable, companyId: string): Promise<RewardsSquareState> {
  const c = (await db.query<{ id: string; name: string; customers_error: string | null }>(
    `select id, coalesce(institution_name, 'Square') as name, customers_error from bank_connections where company_id = $1 and provider = 'square' and status <> 'disconnected' order by created_at limit 1`, [companyId])).rows[0];
  const n = (await db.query<{ members: number; linked: number; with_phone: number; on: boolean | null; auto_join: boolean | null }>(
    `select count(*)::int as members, count(square_customer_id)::int as linked, count(phone)::int as with_phone,
            (select square_enabled from rewards_programs where company_id = $1) as on, (select square_auto_join from rewards_programs where company_id = $1) as auto_join
       from rewards_members where company_id = $1`, [companyId])).rows[0];
  return {
    connection: c ? { id: c.id, name: c.name, needs_sign_in: c.customers_error === "scopes", error: c.customers_error && c.customers_error !== "scopes" ? c.customers_error : null } : null,
    on: n.on ?? true, auto_join: n.auto_join ?? false, members: n.members, linked: n.linked, with_phone: n.with_phone,
  };
}
