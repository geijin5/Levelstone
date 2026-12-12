import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { importStatement } from "@/lib/services/banking";
import { checkStatement } from "@/lib/services/statement-check";
import { applyMapping, guessMapping, parseCsv } from "@/lib/banking/parse";
import { openingBalance } from "@/lib/banking/facts";

// Two accounts at the same bank, whose files look alike: the check has to tell them apart.
let base: BaseDb, db: Db, co: string, north: string, south: string, feedAcct: string;
const file = (accountId: string, text: string, fileName = "all-activity.csv") => ({ accountId, fileName, text, mapping: /<OFX>/.test(text) ? null : guessMapping(parseCsv(text)) });
const check = async (accountId: string, text: string) => (await checkStatement(db, co, file(accountId, text))).map((w) => [w.key, w.tone, w.suggested?.id ?? null]);
const bring = (accountId: string, text: string) => importStatement(db, co, file(accountId, text));

// newest first, with a running balance, the way Square exports them
const HEAD = `"Date","Details","Amount","Balance"`;
const northOct = `${HEAD}\n10/30/2026,Flour,-20.00,80.00\n10/20/2026,Takings,60.00,100.00\n10/10/2026,Opening,40.00,40.00`;
const southOct = `${HEAD}\n10/31/2026,Rent,-50.00,250.00\n10/15/2026,Takings,200.00,300.00\n10/05/2026,Opening,100.00,100.00`;
const northNov = `${HEAD}\n11/12/2026,Sugar,-5.00,105.00\n11/02/2026,Takings,30.00,110.00`;
const ofx = (acct: string) => `OFXHEADER:100\n<OFX><BANKACCTFROM><BANKID>1<ACCTID>${acct}</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20261201<TRNAMT>-9.00<FITID>${acct}-1<NAME>SHOP</STMTTRN></BANKTRANLIST></OFX>`;

beforeAll(async () => {
  process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-check-"));
  delete process.env.SUPABASE_URL;
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Two Shops", timezone: "America/Chicago" });
  const add = async (name: string) => (await base.query<{ id: string }>(`insert into accounts (company_id, name, account_type, detail_type) values ($1,$2,'bank','checking') returning id`, [co, name])).rows[0].id;
  north = await add("North shop"); south = await add("South shop"); feedAcct = await add("Card sales");
  await bring(north, northOct);
  await bring(south, southOct);
});

describe("the running balance", () => {
  const opening = (t: string) => { const r = parseCsv(t), m = guessMapping(r); return openingBalance(r, m, applyMapping(r, m)); };
  it("gives the opening balance in either order, and nothing when it doesn't add up", () => {
    expect(opening(northNov)).toBe(8000);
    expect(opening(`${HEAD}\n11/02/2026,Takings,30.00,110.00\n11/12/2026,Sugar,-5.00,105.00`)).toBe(8000);
    expect(opening(`${HEAD}\n11/02/2026,Takings,30.00,999.00\n11/12/2026,Sugar,-5.00,105.00`)).toBeNull();
    expect(opening(`Date,Details,Amount\n11/02/2026,Takings,30.00`)).toBeNull();
  });
});

describe("checking a statement before it's imported", () => {
  it("says which account the next month belongs to from its balance", async () => {
    expect(await check(north, northNov)).toEqual([]);
    expect(await check(south, northNov)).toEqual([["balance", "stop", north]]);
  });

  it("stops a file another account already has, but not importing the same file again", async () => {
    expect(await check(south, northOct)).toContainEqual(["overlap", "stop", north]);
    expect(await check(north, northOct)).toEqual([]);
  });

  it("learns the account number from a bank download, and uses one in the account's name", async () => {
    await bring(south, ofx("0000001111"));
    expect(await check(south, ofx("0000001111"))).toEqual([]);
    expect(await check(south, ofx("0000002222"))).toEqual([["number", "stop", null]]);
    expect(await check(north, ofx("0000001111"))).toContainEqual(["number", "stop", south]);
    await base.query(`update accounts set name = 'North shop 2222' where id = $1`, [north]);
    expect(await check(south, ofx("0000002222"))).toEqual([["number", "stop", north]]);
    await base.query(`update accounts set name = 'North shop' where id = $1`, [north]);
  });

  it("stops a file beside a feed that covers the same days; older history is fine", async () => {
    const c = (await base.query<{ id: string }>(`insert into bank_connections (company_id, provider, external_item_id, institution_name) values ($1,'square','m1','Square') returning id`, [co])).rows[0].id;
    const b = (await base.query<{ id: string }>(`insert into bank_accounts (company_id, account_id, name, connection_id) values ($1,$2,'Card sales',$3) returning id`, [co, feedAcct, c])).rows[0].id;
    await base.query(`insert into bank_feed_txns (company_id, bank_account_id, external_id, posted_date, amount_cents, description) values ($1,$2,'s1','2026-11-01',1234,'Sale')`, [co, b]);
    expect(await check(feedAcct, `Date,Details,Amount\n11/02/2026,Sale,12.34`)).toEqual([["connected", "stop", null]]);
    expect(await check(feedAcct, `Date,Details,Amount\n09/02/2026,Sale,12.34`)).toEqual([]);
  });

  it("mentions a gap, without stopping", async () => {
    expect(await check(north, `Date,Details,Amount\n12/20/2026,Late,1.00`)).toEqual([["gap", "info", null]]);
  });

  it("sees only the caller's own books", async () => {
    const other = asUser(base, await makeUser(base));
    expect(await checkStatement(other, co, file(south, northOct))).toEqual([]);
  });
});
