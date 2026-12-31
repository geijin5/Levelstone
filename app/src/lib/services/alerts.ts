import "server-only";
import * as webpushModule from "web-push";
import { z } from "zod";
import { BRAND_COLORS } from "@/lib/brand";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { appUrl } from "@/lib/auth/session";
import { getTransport, type Transport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { maskPhone, normalizePhone, smsConfigured, twilioSend, type SmsSend } from "@/lib/sms/send";
import { UserError } from "./lists";

// a CommonJS package: its functions sit on the module or on its default, depending on the bundler
const webpush = ((webpushModule as unknown as { default?: typeof webpushModule }).default ?? webpushModule) as typeof webpushModule;

/**
 * Alerts to the people running the shops: a stock item running out or getting low at a shop, and
 * a checklist reading outside its range (a warm freezer). Each person picks what they hear about,
 * by email, by notification on their phone (Web Push, through the installed app), or both.
 * Stock alerts go once, as an item changes state at a shop; restocking makes it ready again.
 */

export type AlertKind = "sold_out" | "running_low" | "readings" | "requests" | "catering" | "break_even";
export const prefsInput = z.object({ byEmail: z.boolean(), byPush: z.boolean(), soldOut: z.boolean(), runningLow: z.boolean(), readings: z.boolean(), requests: z.boolean().default(true), catering: z.boolean().default(true), breakEven: z.boolean().default(true), bySms: z.boolean().default(false) });
export type AlertPrefs = z.infer<typeof prefsInput>;
const DEFAULTS: AlertPrefs = { byEmail: false, byPush: false, soldOut: true, runningLow: false, readings: true, requests: true, catering: true, breakEven: true, bySms: false };
export type SmsState = { configured: boolean; phone: string | null; verified: boolean; waiting: boolean };

export async function alertPrefs(db: Queryable, companyId: string, userId: string): Promise<AlertPrefs & { devices: number; sms: SmsState }> {
  const p = (await db.query<{ by_email: boolean; by_push: boolean; sold_out: boolean; running_low: boolean; readings: boolean; requests: boolean; catering: boolean; break_even: boolean;
    by_sms: boolean; sms_phone: string | null; verified: boolean; waiting: boolean }>(
    `select by_email, by_push, sold_out, running_low, readings, requests, catering, break_even, by_sms, sms_phone,
            sms_verified_at is not null as verified, (sms_code_hash is not null and sms_code_expires > now()) as waiting
       from alert_prefs where company_id = $1 and user_id = $2`, [companyId, userId])).rows[0];
  const devices = (await db.query<{ n: number }>(`select count(*)::int as n from push_subscriptions where user_id = $1`, [userId])).rows[0].n;
  const sms: SmsState = { configured: smsConfigured(), phone: p?.sms_phone ? maskPhone(p.sms_phone) : null, verified: !!p?.verified, waiting: !!p?.waiting };
  return { ...(p ? { byEmail: p.by_email, byPush: p.by_push, soldOut: p.sold_out, runningLow: p.running_low, readings: p.readings, requests: p.requests, catering: p.catering, breakEven: p.break_even, bySms: p.by_sms && p.verified } : DEFAULTS), devices, sms };
}

export async function saveAlertPrefs(db: Queryable, companyId: string, userId: string, raw: z.input<typeof prefsInput>): Promise<void> {
  const p = prefsInput.parse(raw);
  await db.query(
    `insert into alert_prefs (company_id, user_id, by_email, by_push, sold_out, running_low, readings, requests, catering, break_even) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     on conflict (company_id, user_id) do update set by_email = $3, by_push = $4, sold_out = $5, running_low = $6, readings = $7, requests = $8, catering = $9, break_even = $10,
       by_sms = $11 and alert_prefs.sms_verified_at is not null, updated_at = now()`,
    [companyId, userId, p.byEmail, p.byPush, p.soldOut, p.runningLow, p.readings, p.requests, p.catering, p.breakEven, p.bySms]);
}

/** the browsers' push services. Anything else is refused, so the server only ever sends to them */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^(.+\.)?push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^(.+\.)?notify\.windows\.com$/];
export const pushEndpointAllowed = (url: string) => {
  try { const u = new URL(url); return u.protocol === "https:" && !u.port && PUSH_HOSTS.some((h) => h.test(u.hostname)); } catch { return false; }
};
export const subscriptionInput = z.object({
  endpoint: z.string().url().max(1000).refine(pushEndpointAllowed, "This browser’s notification service isn’t supported"),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(4).max(100) }),
  label: z.string().max(100).optional(),
});
export async function savePushSubscription(db: Queryable, userId: string, raw: z.input<typeof subscriptionInput>): Promise<void> {
  const s = subscriptionInput.parse(raw);
  await db.query(
    `insert into push_subscriptions (user_id, endpoint, p256dh, auth, label) values ($1,$2,$3,$4,$5)
     on conflict (endpoint) do update set user_id = $1, p256dh = $3, auth = $4, label = $5`,
    [userId, s.endpoint, s.keys.p256dh, s.keys.auth, s.label?.slice(0, 100) ?? null]);
}
/** is this browser's subscription one the server will send to? */
export async function pushRegistered(db: Queryable, userId: string, endpoint: string): Promise<boolean> {
  return (await db.query(`select 1 from push_subscriptions where user_id = $1 and endpoint = $2`, [userId, endpoint])).rows.length > 0;
}
export async function removePushSubscription(db: Queryable, endpoint: string): Promise<void> {
  await db.query(`delete from push_subscriptions where endpoint = $1`, [endpoint]);
}

/** the server's Web Push key pair, made the first time it's needed. Server only */
export async function vapidKeys(base: Queryable): Promise<{ publicKey: string; privateKey: string }> {
  const got = (await base.query<{ value: string }>(`select value from app_secrets where name = 'vapid'`)).rows[0];
  if (got) return JSON.parse(got.value);
  const k = webpush.generateVAPIDKeys();
  await base.query(`insert into app_secrets (name, value) values ('vapid', $1) on conflict (name) do nothing`, [JSON.stringify(k)]);
  return JSON.parse((await base.query<{ value: string }>(`select value from app_secrets where name = 'vapid'`)).rows[0].value);
}

export type PushMessage = { title: string; body: string; url: string; tag: string };
export type PushResult = "ok" | "gone" | "failed";
/** a sender answers "ok", "gone" (the phone's subscription no longer exists) or "failed", with what the push service said */
export type PushSend = (sub: { endpoint: string; p256dh: string; auth: string }, msg: PushMessage) => Promise<PushResult | { result: PushResult; detail: string }>;
const outcome = (r: PushResult | { result: PushResult; detail: string }) => (typeof r === "string" ? { result: r, detail: "" } : r);

/** the real sender: through the phone maker's push service, signed with the server's keys */
export function webPushSender(keys: { publicKey: string; privateKey: string }): PushSend {
  const url = appUrl();
  // the push services want a contact: the app's https address, or a placeholder mailbox when there isn't one
  const subject = url.startsWith("https://") ? url : "mailto:alerts@levelstone.invalid";
  return async (sub, msg) => {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(msg),
        { vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: 6 * 3600, urgency: "high", timeout: 10_000 });
      return "ok";
    } catch (e) {
      const err = e as { statusCode?: number; body?: string; message: string };
      const status = err.statusCode;
      const detail = `${status ?? "no answer"}${err.body ? ` ${String(err.body).slice(0, 200).trim()}` : ""}` || err.message;
      console.error(`push to ${new URL(sub.endpoint).host} failed: ${detail} (${err.message})`);
      return { result: status === 404 || status === 410 ? "gone" : "failed", detail };
    }
  };
}

export type Deps = { transport?: Transport; push?: PushSend; sms?: SmsSend; backoffMs?: number[] };
const escapeHtml = (x: string) => x.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const COLUMN: Record<AlertKind, string> = { sold_out: "sold_out", running_low: "running_low", readings: "readings", requests: "requests", catering: "catering", break_even: "break_even" };

/** sends one alert to everyone in the company who wants this kind. Server only (base db) */
export async function notify(base: BaseDb, companyId: string, kind: AlertKind, a: { title: string; lines: string[]; href: string }, deps: Deps = {}): Promise<{ emails: number; pushes: number; texts?: number }> {
  const people = (await base.query<{ user_id: string; email: string; by_email: boolean; by_push: boolean; phone: string | null }>(
    `select p.user_id, u.email::text as email, p.by_email, p.by_push, case when p.by_sms and p.sms_verified_at is not null then p.sms_phone end as phone
       from alert_prefs p join company_members m on m.company_id = p.company_id and m.user_id = p.user_id and m.status = 'active'
       join app_auth.users u on u.id = p.user_id
      where p.company_id = $1 and p.${COLUMN[kind]} and (p.by_email or p.by_push or (p.by_sms and p.sms_verified_at is not null))${kind === "break_even" ? " and m.role <> 'staff'" : ""}`, [companyId])).rows;
  if (!people.length) return { emails: 0, pushes: 0 };
  const url = appUrl();
  const co = (await base.query<{ name: string }>(`select name from companies where id = $1`, [companyId])).rows[0]?.name ?? "";
  let emails = 0, pushes = 0;

  const to = people.filter((p) => p.by_email).map((p) => p.email);
  if (to.length) {
    const subject = `${co}: ${a.title}`;
    const text = [...a.lines.map((l) => `- ${l}`), "", `Open Levelstone: ${url}${a.href}`, `Change your alerts: ${url}/stock/alerts`].join("\n");
    const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink}"><ul>${a.lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>`
      + `<p><a href="${escapeHtml(url + a.href)}" style="color:${BRAND_COLORS.accent}">Open Levelstone</a></p><p><a href="${escapeHtml(url)}/stock/alerts" style="color:${BRAND_COLORS.muted}">Change your alerts</a></p></div>`;
    const msg = await base.query<{ id: string }>(
      `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'stock_alert', $2, $3, $4) returning id`,
      [companyId, to, subject.slice(0, 300), `alert:${companyId}:${kind}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`]);
    const d = await deliverEach(deps.transport ?? getTransport(), to, { subject, text, html, tag: "stock_alert" }, deps.backoffMs);
    await recordDelivery(base, msg.rows[0].id, d);
    emails = d.delivered.length;
  }

  const pushTo = people.filter((p) => p.by_push).map((p) => p.user_id);
  if (pushTo.length) {
    const subs = (await base.query<{ id: string; endpoint: string; p256dh: string; auth: string }>(
      `select id, endpoint, p256dh, auth from push_subscriptions where user_id = any($1::uuid[])`, [pushTo])).rows;
    if (subs.length) {
      const send = deps.push ?? webPushSender(await vapidKeys(base));
      const body = a.lines.slice(0, 4).join("\n") + (a.lines.length > 4 ? `\n+${a.lines.length - 4} more` : "");
      for (const s of subs.filter((x) => pushEndpointAllowed(x.endpoint))) {
        const r = outcome(await send(s, { title: a.title, body, url: a.href, tag: `levelstone-${kind}` })).result;
        if (r === "ok") { pushes++; await base.query(`update push_subscriptions set last_sent_at = now() where id = $1`, [s.id]); }
        if (r === "gone") await base.query(`delete from push_subscriptions where id = $1`, [s.id]);
      }
    }
  }
  let texts = 0;
  const phones = [...new Set(people.map((p) => p.phone).filter((x): x is string => !!x))];
  if (phones.length && (deps.sms || smsConfigured())) {
    const send = deps.sms ?? twilioSend;
    const body = smsBody(co, a.title, a.lines, url + a.href);
    for (const ph of phones) {
      const r = await send(ph, body);
      if (r.result === "ok") texts++;
      // they replied STOP, or the number can't get texts: stop trying it until they set it up again
      else if (r.result === "stopped" || r.result === "bad_number") await base.query(`update alert_prefs set by_sms = false where company_id = $1 and sms_phone = $2`, [companyId, ph]);
      else console.error(`alert text ${companyId}: ${r.detail ?? r.result}`);
    }
  }
  return { emails, pushes, texts };
}

/** one text, short: the business, the title, a line or two, and the link */
export function smsBody(co: string, title: string, lines: string[], link: string): string {
  const head = `${co ? `${co}: ` : ""}${title}`;
  const extra = lines.filter((l) => l !== title).slice(0, 2).join("; ");
  const more = lines.length > 3 ? ` (+${lines.length - 3} more)` : "";
  const text = `${head}${extra ? `. ${extra}` : ""}${more}`;
  return `${text.length > 230 ? `${text.slice(0, 229)}…` : text}\n${link}`;
}

// ── text messages: a number is checked with a code before anything is sent to it ─────────────
const codeHash = (userId: string, code: string) => createHash("sha256").update(`${userId}:${code}`).digest("hex");

/** texts a 6-digit code to the number. Server only (base db) */
export async function startSmsCheck(base: BaseDb, companyId: string, userId: string, raw: string, deps: Deps = {}): Promise<string> {
  if (!deps.sms && !smsConfigured()) throw new UserError("Texting isn’t set up on this server yet");
  const phone = normalizePhone(raw);
  if (!phone) throw new UserError("Enter a phone number like (406) 555-0100");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const r = await (deps.sms ?? twilioSend)(phone, `Your Levelstone code is ${code}. It works for 10 minutes.`);
  if (r.result === "bad_number") throw new UserError("That number can’t get text messages");
  if (r.result === "stopped") throw new UserError("That number replied STOP to us. Text START to the Levelstone number, then try again");
  if (r.result !== "ok") throw new UserError(`The text didn’t go: ${r.detail ?? "try again in a minute"}`);
  await base.query(
    `insert into alert_prefs (company_id, user_id, sms_phone, sms_code_hash, sms_code_expires, sms_code_tries, sms_verified_at, by_sms) values ($1,$2,$3,$4, now() + interval '10 minutes', 0, null, false)
     on conflict (company_id, user_id) do update set sms_phone = $3, sms_code_hash = $4, sms_code_expires = now() + interval '10 minutes', sms_code_tries = 0, sms_verified_at = null, by_sms = false, updated_at = now()`,
    [companyId, userId, phone, codeHash(userId, code)]);
  return maskPhone(phone);
}

/** the code they got: right, and the number is theirs; five wrong tries and they start again */
export async function confirmSms(db: Queryable, companyId: string, userId: string, raw: string): Promise<void> {
  const code = raw.replace(/\D/g, "");
  const p = (await db.query<{ sms_code_hash: string | null; live: boolean; sms_code_tries: number }>(
    `select sms_code_hash, sms_code_expires > now() as live, sms_code_tries from alert_prefs where company_id = $1 and user_id = $2`, [companyId, userId])).rows[0];
  if (!p?.sms_code_hash || !p.live) throw new UserError("That code has run out. Send a new one");
  if (p.sms_code_tries >= 5) throw new UserError("Too many wrong codes. Send a new one");
  const want = Buffer.from(p.sms_code_hash, "hex"), got = Buffer.from(codeHash(userId, code), "hex");
  if (code.length !== 6 || !timingSafeEqual(want, got)) {
    await db.query(`update alert_prefs set sms_code_tries = sms_code_tries + 1 where company_id = $1 and user_id = $2`, [companyId, userId]);
    throw new UserError("That code isn’t right");
  }
  await db.query(`update alert_prefs set sms_verified_at = now(), by_sms = true, sms_code_hash = null, sms_code_expires = null, sms_code_tries = 0, updated_at = now()
                   where company_id = $1 and user_id = $2`, [companyId, userId]);
}

export async function removeSms(db: Queryable, companyId: string, userId: string): Promise<void> {
  await db.query(`update alert_prefs set by_sms = false, sms_phone = null, sms_verified_at = null, sms_code_hash = null, sms_code_expires = null, updated_at = now()
                   where company_id = $1 and user_id = $2`, [companyId, userId]);
}

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

/**
 * Looks at every active item at every shop it's been at, and alerts on the ones that have just run
 * out or got low. The first look at an item (a new one, or the first run) only remembers its state.
 */
export async function checkStockAlerts(base: BaseDb, companyId: string, deps: Deps = {}): Promise<{ out: number; low: number }> {
  const rows = (await base.query<{ id: string; name: string; unit: string; reorder_at: string | null; location_key: string; location: string | null; qty: string; was: string | null }>(
    `select i.id, i.name, i.unit, i.reorder_at::text, coalesce(m.location_id::text, 'none') as location_key, l.name as location, sum(m.qty)::text as qty, s.state as was
       from stock_items i join stock_moves m on m.stock_item_id = i.id left join locations l on l.id = m.location_id
       left join stock_alert_state s on s.stock_item_id = i.id and s.location_key = coalesce(m.location_id::text, 'none')
      where i.company_id = $1 and i.is_active
      group by i.id, i.name, i.unit, i.reorder_at, m.location_id, l.name, s.state`, [companyId])).rows;
  const shops = new Set(rows.map((r) => r.location_key)).size;
  const out: string[] = [], low: string[] = [];
  for (const r of rows) {
    const q = Number(r.qty), reorder = r.reorder_at == null ? null : Number(r.reorder_at);
    const state = q <= 0 ? "out" : reorder != null && q <= reorder ? "low" : "ok";
    if (state === r.was) continue;
    await base.query(
      `insert into stock_alert_state (company_id, stock_item_id, location_key, state) values ($1,$2,$3,$4)
       on conflict (stock_item_id, location_key) do update set state = $4, changed_at = now()`, [companyId, r.id, r.location_key, state]);
    if (r.was == null) continue;
    const where = shops > 1 && r.location ? ` at ${r.location}` : "";
    if (state === "out") out.push(`${r.name} is out${where}`);
    else if (state === "low" && r.was === "ok") low.push(`${r.name} is running low${where}: ${fmt(q)} ${r.unit} left`);
  }
  if (out.length) await notify(base, companyId, "sold_out", { title: out.length === 1 ? out[0] : `${out.length} items are out`, lines: out, href: "/stock/shopping" }, deps);
  if (low.length) await notify(base, companyId, "running_low", { title: low.length === 1 ? low[0].split(":")[0] : `${low.length} items are running low`, lines: low, href: "/stock/shopping" }, deps);
  return { out: out.length, low: low.length };
}

/** after a stock change in a request: alerts, without making the person wait or fail on them */
export async function stockAlertsQuietly(base: BaseDb, companyId: string): Promise<void> {
  try { await checkStockAlerts(base, companyId); } catch (e) { console.error(`stock alerts ${companyId}: ${(e as Error).message}`); }
}

/** a test to just this person, by every way they've turned on */
export type TestResult = { emails: number; pushes: number; texts: number; none: boolean; phones: number; problems: string[]; removed: number };
export async function testAlert(base: BaseDb, companyId: string, userId: string, deps: Deps = {}): Promise<TestResult> {
  const p = (await base.query<{ by_email: boolean; by_push: boolean; email: string; phone: string | null }>(
    `select p.by_email, p.by_push, u.email::text as email, case when p.by_sms and p.sms_verified_at is not null then p.sms_phone end as phone
       from alert_prefs p join app_auth.users u on u.id = p.user_id where p.company_id = $1 and p.user_id = $2`, [companyId, userId])).rows[0];
  if (!p || (!p.by_email && !p.by_push && !p.phone)) return { emails: 0, pushes: 0, texts: 0, none: true, phones: 0, problems: [], removed: 0 };
  let emails = 0, pushes = 0, removed = 0, texts = 0;
  const problems: string[] = [];
  const title = "Test alert from Levelstone";
  const line = "Alerts are working. You’ll hear about stock that runs out here.";
  if (p.by_email) {
    const d = await deliverEach(deps.transport ?? getTransport(), [p.email], { subject: title, text: `${line}\n\nChange your alerts: ${appUrl()}/stock/alerts`, html: `<p>${escapeHtml(line)}</p>`, tag: "stock_alert" }, deps.backoffMs);
    emails = d.delivered.length;
  }
  const subs = p.by_push ? (await base.query<{ id: string; endpoint: string; p256dh: string; auth: string }>(`select id, endpoint, p256dh, auth from push_subscriptions where user_id = $1`, [userId])).rows.filter((x) => pushEndpointAllowed(x.endpoint)) : [];
  if (subs.length) {
    const send = deps.push ?? webPushSender(await vapidKeys(base));
    for (const s of subs) {
      const r = outcome(await send(s, { title, body: line, url: "/stock/alerts", tag: "levelstone-test" }));
      if (r.result === "ok") { pushes++; continue; }
      const host = new URL(s.endpoint).host.includes("apple") ? "Apple" : new URL(s.endpoint).host.includes("google") ? "Google" : "The phone’s notification service";
      problems.push(`${host} said ${r.detail || "no"}`);
      if (r.result === "gone") { removed++; await base.query(`delete from push_subscriptions where id = $1`, [s.id]); }
    }
  }
  if (p.phone && (deps.sms || smsConfigured())) {
    const r = await (deps.sms ?? twilioSend)(p.phone, `${title}: texts are working.`);
    if (r.result === "ok") texts++;
    else problems.push(`The text didn’t go: ${r.detail ?? r.result}`);
  }
  return { emails, pushes, texts, none: false, phones: subs.length, problems, removed };
}
