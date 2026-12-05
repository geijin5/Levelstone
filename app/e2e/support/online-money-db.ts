/**
 * For e2e/online-money.spec.ts: before its own server starts, give the seeded books (at PGLITE_DIR)
 *  - a Stripe account that can take payments, so invoices get a Pay button;
 *  - a known link token on one open invoice (OM_TOKEN);
 *  - a Plaid connection that needs signing in again, feeding Checking.
 * No call goes to Stripe or Plaid. Run with tsx.
 */
import { createHash } from "node:crypto";
import { openDb } from "../../src/lib/db/core";
import { encryptField } from "../../src/lib/crypto/secrets";

async function main() {
  const db = await openDb(process.env.PGLITE_DIR);
  const co = (await db.query<{ id: string }>(`select id from companies order by created_at limit 1`)).rows[0].id;
  await db.query(`insert into payment_accounts (company_id, stripe_account_id, charges_enabled, payouts_enabled, details_submitted) values ($1, 'acct_e2e_only', true, true, true)`, [co]);
  const inv = (await db.query<{ id: string }>(
    `select id from transactions where company_id = $1 and txn_type = 'invoice' and voided_at is null and balance_cents > 100 and status <> 'draft' order by txn_date desc limit 1`, [co],
  )).rows[0].id;
  await db.query(`update transactions set public_token_hash = $2 where id = $1`, [inv, createHash("sha256").update(process.env.OM_TOKEN!).digest("hex")]);
  const conn = (await db.query<{ id: string }>(
    `insert into bank_connections (company_id, provider, institution_name, external_item_id, status, error_code) values ($1, 'plaid', 'Riverside Test Bank', 'item-e2e', 'needs_reauth', 'ITEM_LOGIN_REQUIRED') returning id`, [co],
  )).rows[0].id;
  await db.query(`insert into bank_connection_secrets (connection_id, access_token_enc) values ($1, $2)`, [conn, encryptField("access-sandbox-e2e")]);
  const checking = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
  await db.query(
    `insert into bank_accounts (company_id, account_id, name, connection_id, external_account_id, mask) values ($1,$2,'Checking',$3,'pa-e2e','0001')
     on conflict (account_id) do update set connection_id = excluded.connection_id, external_account_id = excluded.external_account_id, mask = excluded.mask`,
    [co, checking, conn],
  );
  await (db as unknown as { close?: () => Promise<void> }).close?.();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
