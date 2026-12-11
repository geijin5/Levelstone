import { appUrl } from "@/lib/auth/session";

/**
 * Square, straight from the business's own Square account (no Plaid). The person signs in on
 * Square's own page (OAuth) and approves read-only access; we keep the tokens encrypted and read
 * their card sales, Square's fees, refunds and payouts.
 *
 * SQUARE_APPLICATION_ID / SQUARE_APPLICATION_SECRET from developer.squareup.com → your app →
 * OAuth. SQUARE_ENV = production | sandbox. The redirect URL to enter there is
 * <APP_URL>/api/square/callback.
 *
 * Plain fetch rather than Square's SDK, like Plaid: a handful of endpoints, easy to fake in tests.
 */

const HOSTS: Record<string, string> = { production: "https://connect.squareup.com", sandbox: "https://connect.squareupsandbox.com" };
const VERSION = "2025-01-23";
export const SQUARE_SCOPES = ["MERCHANT_PROFILE_READ", "PAYMENTS_READ", "PAYOUTS_READ"];

export const squareConfigured = () => !!(process.env.SQUARE_APPLICATION_ID?.trim() && process.env.SQUARE_APPLICATION_SECRET?.trim());
export const squareRedirectUri = () => `${appUrl()}/api/square/callback`;

function host(): string {
  const env = process.env.SQUARE_ENV?.trim() || "production";
  const h = HOSTS[env];
  if (!h) throw new Error(`SQUARE_ENV must be production or sandbox, not ${JSON.stringify(env)}`);
  return h;
}

export class SquareError extends Error {
  constructor(public code: string, message: string, public status: number) { super(message); }
  /** the person has to sign in to Square again */
  get reauth() { return this.status === 401 || this.code === "UNAUTHORIZED" || this.code === "ACCESS_TOKEN_EXPIRED" || this.code === "ACCESS_TOKEN_REVOKED" || this.code === "INSUFFICIENT_SCOPES"; }
}

export type Money = { amount: number; currency: string };
export type SquareTokens = { access: string; refresh: string | null; expiresAt: string | null };
export type SquarePayment = {
  id: string; created_at: string; status: string; source_type?: string; location_id?: string;
  total_money?: Money; amount_money?: Money; processing_fee?: { amount_money?: Money }[];
  note?: string; receipt_number?: string; card_details?: { card?: { card_brand?: string; last_4?: string } };
};
export type SquareRefund = { id: string; created_at: string; status: string; payment_id?: string; amount_money?: Money; processing_fee?: { amount_money?: Money }[] };
export type SquarePayout = { id: string; created_at: string; arrival_date?: string; status: string; amount_money?: Money };
/** one thing a payout paid out: a sale (CHARGE), a refund, a fee or an adjustment */
export type SquarePayoutEntry = {
  id: string; type: string; net_amount_money?: Money;
  type_charge_details?: { payment_id?: string }; type_refund_details?: { payment_id?: string; refund_id?: string };
};

export type SquareApi = {
  authorizeUrl(state: string): string;
  exchange(code: string): Promise<SquareTokens & { merchantId: string }>;
  refresh(refreshToken: string): Promise<SquareTokens>;
  revoke(accessToken: string): Promise<void>;
  merchant(token: string): Promise<{ id: string; name: string; currency: string | null }>;
  locations(token: string): Promise<{ id: string; name: string }[]>;
  payments(token: string, locationId: string, begin: string, end: string): Promise<SquarePayment[]>;
  refunds(token: string, locationId: string, begin: string, end: string): Promise<SquareRefund[]>;
  payouts(token: string, locationId: string, begin: string, end: string): Promise<SquarePayout[]>;
  payoutEntries(token: string, payoutId: string): Promise<SquarePayoutEntry[]>;
};

async function call<T>(path: string, init: { method?: string; token?: string; body?: unknown; auth?: string } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${host()}${path}`, {
      method: init.method ?? (init.body ? "POST" : "GET"),
      headers: {
        "Square-Version": VERSION,
        "Content-Type": "application/json",
        ...(init.auth ? { Authorization: init.auth } : init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new SquareError("UNREACHABLE", (e as Error).message, 0);
  }
  const json = (await res.json().catch(() => ({}))) as { errors?: { code?: string; detail?: string }[]; message?: string; type?: string } & T;
  if (!res.ok) {
    const err = json.errors?.[0];
    throw new SquareError(err?.code ?? json.type ?? `HTTP_${res.status}`, err?.detail ?? json.message ?? `Square answered ${res.status}`, res.status);
  }
  return json;
}

/** every page of a list endpoint */
async function all<T>(path: string, key: string, token: string, params: Record<string, string>): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 500; i++) {
    const q = new URLSearchParams({ ...params, ...(cursor ? { cursor } : {}) });
    const r = await call<Record<string, unknown>>(`${path}?${q}`, { token });
    out.push(...((r[key] as T[] | undefined) ?? []));
    cursor = r.cursor as string | undefined;
    if (!cursor) break;
  }
  return out;
}

const tokens = (r: { access_token: string; refresh_token?: string; expires_at?: string }): SquareTokens =>
  ({ access: r.access_token, refresh: r.refresh_token ?? null, expiresAt: r.expires_at ?? null });

export const square: SquareApi = {
  authorizeUrl(state) {
    const q = new URLSearchParams({ client_id: process.env.SQUARE_APPLICATION_ID!.trim(), scope: SQUARE_SCOPES.join(" "), session: "false", state, redirect_uri: squareRedirectUri() });
    return `${host()}/oauth2/authorize?${q}`;
  },
  async exchange(code) {
    const r = await call<{ access_token: string; refresh_token?: string; expires_at?: string; merchant_id: string }>("/oauth2/token", {
      body: { client_id: process.env.SQUARE_APPLICATION_ID!.trim(), client_secret: process.env.SQUARE_APPLICATION_SECRET!.trim(), code, grant_type: "authorization_code", redirect_uri: squareRedirectUri() },
    });
    return { ...tokens(r), merchantId: r.merchant_id };
  },
  async refresh(refreshToken) {
    const r = await call<{ access_token: string; refresh_token?: string; expires_at?: string }>("/oauth2/token", {
      body: { client_id: process.env.SQUARE_APPLICATION_ID!.trim(), client_secret: process.env.SQUARE_APPLICATION_SECRET!.trim(), refresh_token: refreshToken, grant_type: "refresh_token" },
    });
    return { ...tokens(r), refresh: r.refresh_token ?? refreshToken };
  },
  async revoke(accessToken) {
    await call("/oauth2/revoke", { auth: `Client ${process.env.SQUARE_APPLICATION_SECRET!.trim()}`, body: { client_id: process.env.SQUARE_APPLICATION_ID!.trim(), access_token: accessToken } });
  },
  async merchant(token) {
    const r = await call<{ merchant?: { id: string; business_name?: string; currency?: string } }>("/v2/merchants/me", { token });
    return { id: r.merchant?.id ?? "", name: r.merchant?.business_name || "Square", currency: r.merchant?.currency ?? null };
  },
  async locations(token) {
    const r = await call<{ locations?: { id: string; name?: string; status?: string }[] }>("/v2/locations", { token });
    return (r.locations ?? []).map((l) => ({ id: l.id, name: l.name || l.id }));
  },
  payments: (token, location_id, begin_time, end_time) => all<SquarePayment>("/v2/payments", "payments", token, { location_id, begin_time, end_time, sort_order: "ASC", limit: "100" }),
  refunds: (token, location_id, begin_time, end_time) => all<SquareRefund>("/v2/refunds", "refunds", token, { location_id, begin_time, end_time, sort_order: "ASC", limit: "100" }),
  payouts: (token, location_id, begin_time, end_time) => all<SquarePayout>("/v2/payouts", "payouts", token, { location_id, begin_time, end_time, sort_order: "ASC", limit: "100" }),
  payoutEntries: (token, payoutId) => all<SquarePayoutEntry>(`/v2/payouts/${encodeURIComponent(payoutId)}/payout-entries`, "payout_entries", token, { limit: "100" }),
};
