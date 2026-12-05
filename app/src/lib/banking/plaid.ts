import { createHash, createPublicKey, verify, type JsonWebKey } from "node:crypto";
import { APP_NAME } from "@/lib/brand";

/**
 * Plaid, through its public REST API with the operator's own keys (PLAID_CLIENT_ID, PLAID_SECRET,
 * PLAID_ENV = sandbox | production). Only the Transactions product, read-only: Levelstone never
 * moves money through Plaid.
 *
 * Plain fetch rather than Plaid's SDK: we use six endpoints, and this keeps the client easy to fake
 * in tests (see PlaidApi).
 */

export type PlaidAccount = {
  account_id: string; name: string; official_name?: string | null; mask: string | null;
  type: string; subtype: string | null;
  balances: { current: number | null; available: number | null; iso_currency_code: string | null };
};
export type PlaidTxn = {
  transaction_id: string; account_id: string; amount: number; iso_currency_code: string | null;
  date: string; authorized_date?: string | null; name: string; merchant_name?: string | null; pending: boolean;
};
export type SyncPage = {
  added: PlaidTxn[]; modified: PlaidTxn[]; removed: { transaction_id: string; account_id?: string }[];
  accounts?: PlaidAccount[]; next_cursor: string; has_more: boolean;
};

export class PlaidError extends Error {
  constructor(public code: string, public type: string, message: string, public status: number) {
    super(`${code}: ${message}`);
  }
}

export type PlaidApi = {
  linkToken(p: { userId: string; accessToken?: string }): Promise<string>;
  exchange(publicToken: string): Promise<{ accessToken: string; itemId: string }>;
  accounts(accessToken: string): Promise<PlaidAccount[]>;
  sync(accessToken: string, cursor: string | null): Promise<SyncPage>;
  removeItem(accessToken: string): Promise<void>;
  verificationKey(keyId: string): Promise<JsonWebKey & { expired_at?: number | null }>;
};

export const plaidConfigured = () => !!(process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET);

/** PLAID_REDIRECT_URI: where a bank sends someone back after signing in on its own site (<APP_URL>/banking/connections/oauth) */
export const plaidRedirectUri = () => process.env.PLAID_REDIRECT_URI?.trim() || null;

const HOSTS: Record<string, string> = { sandbox: "https://sandbox.plaid.com", production: "https://production.plaid.com" };
const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

async function call<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const env = process.env.PLAID_ENV || "sandbox";
  const host = HOSTS[env];
  if (!host) throw new Error(`PLAID_ENV must be sandbox or production, not ${JSON.stringify(env)}`);
  if (!plaidConfigured()) throw new Error("PLAID_CLIENT_ID and PLAID_SECRET are not set");
  const res = await fetch(`${host}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Plaid-Version": "2020-09-14" },
    body: JSON.stringify({ client_id: process.env.PLAID_CLIENT_ID, secret: process.env.PLAID_SECRET, ...body }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    // Plaid's error body: error_type, error_code, error_message. Never log the request (it has the secret).
    throw new PlaidError(String(json.error_code ?? "UNKNOWN"), String(json.error_type ?? "API_ERROR"), String(json.error_message ?? res.statusText), res.status);
  }
  return json as T;
}

export const plaid: PlaidApi = {
  async linkToken({ userId, accessToken }) {
    const r = await call<{ link_token: string }>("/link/token/create", {
      client_name: APP_NAME.slice(0, 30),
      language: "en",
      country_codes: ["US"],
      user: { client_user_id: userId },
      webhook: `${appUrl()}/api/webhooks/plaid`,
      // banks that sign people in on their own site or app (OAuth) send them back here; on a phone's
      // browser that's a full-page redirect. The address has to be registered in Plaid's dashboard.
      ...(plaidRedirectUri() ? { redirect_uri: plaidRedirectUri() } : {}),
      // update mode (reconnecting) passes the item's token and no products
      ...(accessToken
        ? { access_token: accessToken }
        : {
            products: ["transactions"],
            transactions: { days_requested: 730 },
            // bank accounts and credit cards: what a set of books has feeds for
            account_filters: { depository: { account_subtypes: ["checking", "savings"] }, credit: { account_subtypes: ["credit card"] } },
          }),
    });
    return r.link_token;
  },
  async exchange(publicToken) {
    const r = await call<{ access_token: string; item_id: string }>("/item/public_token/exchange", { public_token: publicToken });
    return { accessToken: r.access_token, itemId: r.item_id };
  },
  async accounts(accessToken) {
    return (await call<{ accounts: PlaidAccount[] }>("/accounts/get", { access_token: accessToken })).accounts;
  },
  async sync(accessToken, cursor) {
    return call<SyncPage>("/transactions/sync", { access_token: accessToken, count: 500, ...(cursor ? { cursor } : {}) });
  },
  async removeItem(accessToken) {
    await call("/item/remove", { access_token: accessToken });
  },
  async verificationKey(keyId) {
    return (await call<{ key: JsonWebKey & { expired_at?: number | null } }>("/webhook_verification_key/get", { key_id: keyId })).key;
  },
};

// ---------------------------------------------------------------------------
// webhook verification: Plaid signs each webhook with an ES256 JWT in the Plaid-Verification header.
// The JWT's payload carries the SHA-256 of the body, and it's only good for 5 minutes.
// ---------------------------------------------------------------------------

const keyCache = new Map<string, JsonWebKey & { expired_at?: number | null }>();

const b64url = (s: string) => Buffer.from(s, "base64url");

export async function verifyPlaidWebhook(body: string, jwt: string | null, api: Pick<PlaidApi, "verificationKey"> = plaid, nowSec = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!jwt) return false;
  const parts = jwt.split(".");
  if (parts.length !== 3) return false;
  let header: { alg?: string; kid?: string }, claims: { iat?: number; request_body_sha256?: string };
  try {
    header = JSON.parse(b64url(parts[0]).toString("utf8"));
    claims = JSON.parse(b64url(parts[1]).toString("utf8"));
  } catch {
    return false;
  }
  if (header.alg !== "ES256" || !header.kid) return false;
  let jwk = keyCache.get(header.kid);
  if (!jwk) {
    try {
      jwk = await api.verificationKey(header.kid);
    } catch {
      return false;
    }
    keyCache.set(header.kid, jwk);
  }
  if (jwk.expired_at != null && jwk.expired_at <= nowSec) return false;
  let ok = false;
  try {
    const pure = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }; // Plaid's key also carries kid, created_at, expired_at
    ok = verify("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), { key: createPublicKey({ key: pure, format: "jwk" }), dsaEncoding: "ieee-p1363" }, b64url(parts[2]));
  } catch {
    return false;
  }
  if (!ok) return false;
  if (typeof claims.iat !== "number" || nowSec - claims.iat > 300 || claims.iat - nowSec > 60) return false;
  return claims.request_body_sha256 === createHash("sha256").update(body, "utf8").digest("hex");
}

/** for tests: forget cached keys */
export const clearPlaidKeyCache = () => keyCache.clear();
