import { appUrl } from "@/lib/auth/session";

/**
 * Square, straight from the business's own Square account. The person signs in on
 * Square's own page (OAuth) and approves read-only access; we keep the tokens encrypted and read
 * their card sales, Square's fees, refunds and payouts.
 *
 * SQUARE_APPLICATION_ID / SQUARE_APPLICATION_SECRET from developer.squareup.com → your app →
 * OAuth. SQUARE_ENV = production | sandbox. The redirect URL to enter there is
 * <APP_URL>/api/square/callback.
 *
 * Plain fetch rather than Square's SDK: a handful of endpoints, easy to fake in tests.
 */

const HOSTS: Record<string, string> = { production: "https://connect.squareup.com", sandbox: "https://connect.squareupsandbox.com" };
const VERSION = "2025-01-23";
// ITEMS_READ and ORDERS_READ: which items sold, for Stock. A connection made before they were asked
// for keeps working for money and is asked to sign in again for items (services/stock-square.ts).
// CUSTOMERS_*: the rewards club finds and adds customers, and writes their rewards on their profile
export const SQUARE_SCOPES = ["MERCHANT_PROFILE_READ", "PAYMENTS_READ", "PAYOUTS_READ", "ITEMS_READ", "ORDERS_READ", "CUSTOMERS_READ", "CUSTOMERS_WRITE"];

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

/** an item variation or add-on (modifier) from Square's catalog */
export type SquareCatalogEntry = { id: string; kind: "variation" | "modifier"; name: string; option: string | null; sku: string | null; upc: string | null; priceCents: number | null };
type OrderLine = {
  uid?: string; catalog_object_id?: string; name?: string; variation_name?: string; quantity?: string; gross_sales_money?: Money; gross_return_money?: Money;
  modifiers?: { uid?: string; catalog_object_id?: string; name?: string; quantity?: string; total_price_money?: Money }[];
};
export type SquareOrder = {
  id: string; location_id?: string; closed_at?: string; state?: string; customer_id?: string;
  total_money?: Money; discounts?: { name?: string; applied_money?: Money }[];
  line_items?: OrderLine[];
  returns?: { return_line_items?: (Omit<OrderLine, "modifiers"> & { return_modifiers?: OrderLine["modifiers"] })[] }[];
};
export type SquareStockApi = {
  refresh(refreshToken: string): Promise<SquareTokens>;
  locations(token: string): Promise<{ id: string; name: string }[]>;
  catalog(token: string): Promise<SquareCatalogEntry[]>;
  /** completed orders closed in [begin, end), oldest first */
  orders(token: string, locationIds: string[], begin: string, end: string): Promise<SquareOrder[]>;
};

export type SquareCustomer = { id: string; given_name?: string; family_name?: string; email_address?: string; phone_number?: string; note?: string; version?: number };
export type SquareCustomersApi = {
  refresh(refreshToken: string): Promise<SquareTokens>;
  get(token: string, id: string): Promise<SquareCustomer | null>;
  findByPhone(token: string, phone: string): Promise<SquareCustomer | null>;
  findByEmail(token: string, email: string): Promise<SquareCustomer | null>;
  create(token: string, c: { givenName: string; familyName: string | null; email: string | null; phone: string | null; referenceId: string; idempotencyKey: string }): Promise<SquareCustomer>;
  /** makes the "Rewards" field on customer profiles, once */
  defineRewardsField(token: string): Promise<void>;
  setRewards(token: string, customerId: string, text: string): Promise<void>;
  /** the "Rewards: …" line in the customer's note, which Square shows on the profile; the rest of the note is kept */
  setNoteLine(token: string, customerId: string, line: string): Promise<void>;
  /** the id of the customer group with this name, made if it isn't there */
  group(token: string, name: string): Promise<string>;
  setInGroup(token: string, customerId: string, groupId: string, on: boolean): Promise<void>;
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

type CatalogObject = {
  id: string; type: string; is_deleted?: boolean;
  item_data?: { name?: string; variations?: { id: string; is_deleted?: boolean; item_variation_data?: { name?: string; sku?: string; upc?: string; price_money?: Money } }[] };
  modifier_list_data?: { name?: string; modifiers?: { id: string; is_deleted?: boolean; modifier_data?: { name?: string; price_money?: Money } }[] };
};

/** whole cents from Square money, or null */
export const cents = (m?: Money): number | null => (m?.amount == null || !Number.isFinite(Number(m.amount)) ? null : Math.round(Number(m.amount)));

export const squareStock: SquareStockApi = {
  refresh: (t) => square.refresh(t),
  locations: (t) => square.locations(t),
  async catalog(token) {
    const out: SquareCatalogEntry[] = [];
    for (const o of await all<CatalogObject>("/v2/catalog/list", "objects", token, { types: "ITEM,MODIFIER_LIST" })) {
      if (o.is_deleted) continue;
      if (o.type === "ITEM") {
        const vs = (o.item_data?.variations ?? []).filter((v) => !v.is_deleted);
        for (const v of vs) {
          const d = v.item_variation_data ?? {};
          out.push({ id: v.id, kind: "variation", name: o.item_data?.name || "Item", option: vs.length > 1 || (d.name && d.name !== "Regular") ? d.name || null : null, sku: d.sku || null, upc: d.upc || null, priceCents: cents(d.price_money) });
        }
      } else if (o.type === "MODIFIER_LIST") {
        for (const m of o.modifier_list_data?.modifiers ?? []) {
          if (!m.is_deleted) out.push({ id: m.id, kind: "modifier", name: m.modifier_data?.name || "Add-on", option: o.modifier_list_data?.name || null, sku: null, upc: null, priceCents: cents(m.modifier_data?.price_money) });
        }
      }
    }
    return out;
  },
  async orders(token, locationIds, begin, end) {
    const out: SquareOrder[] = [];
    // Square takes up to 10 locations a search
    for (let k = 0; k < locationIds.length; k += 10) {
      let cursor: string | undefined;
      for (let i = 0; i < 1000; i++) {
        const r = await call<{ orders?: SquareOrder[]; cursor?: string }>("/v2/orders/search", {
          token,
          body: {
            location_ids: locationIds.slice(k, k + 10), limit: 500, ...(cursor ? { cursor } : {}),
            query: { filter: { state_filter: { states: ["COMPLETED"] }, date_time_filter: { closed_at: { start_at: begin, end_at: end } } }, sort: { sort_field: "CLOSED_AT", sort_order: "ASC" } },
          },
        });
        out.push(...(r.orders ?? []));
        cursor = r.cursor;
        if (!cursor) break;
      }
    }
    return out;
  },
};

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

/** the profile field the rewards are written in. Read-only to the seller, so the register shows it */
export const REWARDS_FIELD = "levelstone_rewards";
async function findOne(token: string, filter: Record<string, unknown>): Promise<SquareCustomer | null> {
  const r = await call<{ customers?: SquareCustomer[] }>("/v2/customers/search", { token, body: { limit: 2, query: { filter } } });
  return r.customers?.[0] ?? null;
}
export const squareCustomers: SquareCustomersApi = {
  refresh: (t) => squareStock.refresh(t),
  async get(token, id) {
    try { return (await call<{ customer?: SquareCustomer }>(`/v2/customers/${encodeURIComponent(id)}`, { token })).customer ?? null; }
    catch (e) { if (e instanceof SquareError && e.status === 404) return null; throw e; }
  },
  findByPhone: (token, phone) => findOne(token, { phone_number: { exact: phone } }),
  findByEmail: (token, email) => findOne(token, { email_address: { exact: email } }),
  async create(token, c) {
    const r = await call<{ customer: SquareCustomer }>("/v2/customers", { token, body: {
      idempotency_key: c.idempotencyKey, given_name: c.givenName, ...(c.familyName ? { family_name: c.familyName } : {}),
      ...(c.email ? { email_address: c.email } : {}), ...(c.phone ? { phone_number: c.phone } : {}), reference_id: c.referenceId, note: "Rewards club member (Levelstone)",
    } });
    return r.customer;
  },
  async defineRewardsField(token) {
    try {
      await call("/v2/customers/custom-attribute-definitions", { token, body: { custom_attribute_definition: {
        key: REWARDS_FIELD, name: "Rewards", description: "Punches and treats from the rewards club. Kept up to date by Levelstone.",
        visibility: "VISIBILITY_READ_ONLY", schema: { $ref: "https://developer-production-s.squarecdn.com/schemas/v1/common.json#squareup.common.String" },
      } } });
    } catch (e) {
      // already there from an earlier run
      if (!(e instanceof SquareError && (e.status === 409 || e.code === "CONFLICT"))) throw e;
    }
  },
  async setRewards(token, customerId, text) {
    await call(`/v2/customers/${encodeURIComponent(customerId)}/custom-attributes/${REWARDS_FIELD}`, { token, body: { custom_attribute: { value: text.slice(0, 1000) } } });
  },
  async setNoteLine(token, customerId, line) {
    const c = (await call<{ customer?: SquareCustomer }>(`/v2/customers/${encodeURIComponent(customerId)}`, { token })).customer;
    if (!c) throw new SquareError("NOT_FOUND", "customer gone", 404);
    const note = withRewardsLine(c.note ?? "", line);
    if (note === (c.note ?? "")) return;
    await call(`/v2/customers/${encodeURIComponent(customerId)}`, { token, method: "PUT", body: { note, ...(c.version != null ? { version: c.version } : {}) } });
  },
  async group(token, name) {
    let cursor: string | undefined;
    do {
      const r = await call<{ groups?: { id: string; name: string }[]; cursor?: string }>(`/v2/customers/groups${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { token });
      const g = r.groups?.find((x) => x.name === name);
      if (g) return g.id;
      cursor = r.cursor;
    } while (cursor);
    return (await call<{ group: { id: string } }>("/v2/customers/groups", { token, body: { idempotency_key: `levelstone-group-${name}`, group: { name } } })).group.id;
  },
  async setInGroup(token, customerId, groupId, on) {
    try { await call(`/v2/customers/${encodeURIComponent(customerId)}/groups/${encodeURIComponent(groupId)}`, { token, method: on ? "PUT" : "DELETE" }); }
    catch (e) { if (!(e instanceof SquareError && e.status === 404 && !on)) throw e; }
  },
};

/** a customer note with Levelstone's one "Rewards: …" line put in (or replaced), everything else left as it was */
export function withRewardsLine(note: string, line: string): string {
  const rest = note.split(/\r?\n/).filter((l) => !/^Rewards: /.test(l) && l.trim() !== "Rewards club member (Levelstone)");
  while (rest.length && !rest[rest.length - 1].trim()) rest.pop();
  return [`Rewards: ${line}`, ...rest].join("\n").slice(0, 500);
}
