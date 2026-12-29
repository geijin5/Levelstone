import type { Queryable } from "@/lib/db/core";
import { UserError } from "@/lib/services/lists";

export type Limit = { key: string; max: number; windowSec: number };

/** the limits, in one place so they're easy to review */
export const LIMITS = {
  signInPerEmail: (email: string): Limit => ({ key: `signin:email:${email}`, max: 10, windowSec: 15 * 60 }),
  signInPerIp: (ip: string): Limit => ({ key: `signin:ip:${ip}`, max: 30, windowSec: 15 * 60 }),
  // a six-digit code can be guessed if you may guess forever; this allows a few typos
  twoStepPerUser: (userId: string): Limit => ({ key: `two-step:user:${userId}`, max: 8, windowSec: 15 * 60 }),
  signUpPerIp: (ip: string): Limit => ({ key: `signup:ip:${ip}`, max: 10, windowSec: 60 * 60 }),
  emailPerAddress: (email: string): Limit => ({ key: `email:to:${email}`, max: 5, windowSec: 60 * 60 }),
  emailPerIp: (ip: string): Limit => ({ key: `email:ip:${ip}`, max: 20, windowSec: 60 * 60 }),
  invoiceEmailPerCompany: (companyId: string): Limit => ({ key: `invoice-email:company:${companyId}`, max: 100, windowSec: 60 * 60 }),
  uploadsPerCompany: (companyId: string): Limit => ({ key: `uploads:company:${companyId}`, max: 300, windowSec: 60 * 60 }),
  receiptReadsPerCompany: (companyId: string): Limit => ({ key: `receipt-read:company:${companyId}`, max: 60, windowSec: 60 * 60 }),
  exportsPerCompany: (companyId: string): Limit => ({ key: `export:company:${companyId}`, max: 10, windowSec: 60 * 60 }),
  // the public feedback page: a few a day from one phone network, and a ceiling per shop
  feedbackPerIp: (ip: string): Limit => ({ key: `feedback:ip:${ip}`, max: 12, windowSec: 60 * 60 }),
  feedbackPerPage: (pageId: string): Limit => ({ key: `feedback:page:${pageId}`, max: 300, windowSec: 60 * 60 }),
  // the public catering request form
  requestPerIp: (ip: string): Limit => ({ key: `catering-request:ip:${ip}`, max: 5, windowSec: 60 * 60 }),
  requestPerForm: (companyId: string): Limit => ({ key: `catering-request:company:${companyId}`, max: 60, windowSec: 60 * 60 }),
  rewardsPerIp: (ip: string): Limit => ({ key: `rewards:ip:${ip}`, max: 10, windowSec: 60 * 60 }),
  rewardsPerProgram: (companyId: string): Limit => ({ key: `rewards:company:${companyId}`, max: 200, windowSec: 60 * 60 }),
  passwordCheckPerUser: (userId: string): Limit => ({ key: `password:user:${userId}`, max: 10, windowSec: 15 * 60 }),
};

export class RateLimited extends UserError {
  constructor(public retryAfterSec: number) {
    super(`Too many attempts. Try again in ${retryAfterSec >= 120 ? `${Math.ceil(retryAfterSec / 60)} minutes` : "a minute"}.`);
  }
}

/** counts a hit; throws RateLimited when the window is full. Fixed windows, stored in Postgres. */
export async function hit(db: Queryable, limit: Limit, now = Date.now()): Promise<void> {
  const start = new Date(Math.floor(now / 1000 / limit.windowSec) * limit.windowSec * 1000);
  const { rows } = await db.query<{ hits: number }>(
    `insert into app_auth.rate_limits (key, window_start, hits) values ($1, $2, 1)
     on conflict (key, window_start) do update set hits = app_auth.rate_limits.hits + 1
     returning hits`,
    [limit.key, start.toISOString()],
  );
  if (rows[0].hits > limit.max) {
    throw new RateLimited(Math.max(1, Math.round((start.getTime() + limit.windowSec * 1000 - now) / 1000)));
  }
}
