import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateRawSync, crc32 } from "node:zlib";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveAttachment, linkAttachment } from "@/lib/services/attachments";
import { exportBooks } from "@/lib/services/export-books";
import { zipStream, type ZipEntry } from "@/lib/util/zip";

let base: BaseDb, a: Db, b: Db, coA: string;
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

/** read a zip back: name → bytes, checking each CRC */
function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const n = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32), at = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
    const raw = buf.subarray(start, start + size);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    expect(crc32(data) >>> 0).toBe(crc);
    out.set(name, data);
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

async function collect(s: ReadableStream<Uint8Array>) {
  const parts: Buffer[] = [];
  const r = s.getReader();
  for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(Buffer.from(value)); }
  return Buffer.concat(parts);
}

beforeAll(async () => {
  process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-export-"));
  delete process.env.SUPABASE_URL;
  base = await freshDb();
  a = asUser(base, await makeUser(base));
  b = asUser(base, await makeUser(base));
  coA = await createCompany(a, { name: "Export Co", timezone: "America/Chicago" });
  await createCompany(b, { name: "Someone Else", timezone: "America/Chicago" });
});

describe("export everything", () => {
  it("writes a zip any unzip tool reads, deflating text and storing what won't shrink", async () => {
    async function* two(): AsyncGenerator<ZipEntry> {
      yield { name: "a.txt", data: Buffer.from("hello ".repeat(500)) };
      yield { name: "Files/é.png", data: PNG };
    }
    const zip = await collect(zipStream(two()));
    const files = unzip(zip);
    expect(files.get("a.txt")!.toString()).toBe("hello ".repeat(500));
    expect(files.get("Files/é.png")!.equals(PNG)).toBe(true);
    expect(zip.length).toBeLessThan(500 * 6);
  });

  it("has the books, the raw tables and the files, and nothing secret", async () => {
    const bank = (await a.query<{ id: string }>(`insert into accounts (company_id, name, account_type, detail_type) values ($1,'Export checking','bank','checking') returning id`, [coA])).rows[0].id;
    const supplies = (await a.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Office supplies'`, [coA])).rows[0].id;
    await a.query(`insert into contacts (company_id, kind, display_name, tax_id) values ($1,'vendor','Paper Co','v1:secret-cipher')`, [coA]);
    const t = (await a.query<{ id: string }>(`insert into transactions (company_id, txn_type, txn_date, account_id, total_cents, subtotal_cents, balance_cents, status, private_note) values ($1,'expense','2026-12-02',$2,1999,1999,0,'closed','Printer paper') returning id`, [coA, bank])).rows[0].id;
    await a.query(`insert into ledger_entries (company_id, transaction_id, txn_date, account_id, debit_cents, credit_cents) values ($1,$2,'2026-12-02',$3,1999,0),($1,$2,'2026-12-02',$4,0,1999)`, [coA, t, supplies, bank]);
    const f = await saveAttachment(a, coA, { name: "receipt.png", bytes: PNG }, null);
    await linkAttachment(a, coA, f, t);

    const files = unzip(await collect(zipStream(exportBooks(a, coA, { includeAudit: true, includeFiles: true }))));
    const names = [...files.keys()];
    expect(names).toEqual(expect.arrayContaining(["READ ME.txt", "Journal.csv", "Transactions.csv", "Chart of accounts.csv", "Customers and vendors.csv", "Audit log.csv", "Data/transactions.csv", "Data/ledger_entries.csv", "Files/receipt.png", "Files.csv"]));
    expect(files.get("Files/receipt.png")!.equals(PNG)).toBe(true);
    const journal = files.get("Journal.csv")!.toString("utf8");
    expect(journal).toContain("Printer paper");
    expect(journal).toMatch(/Office supplies,19\.99,/);
    // the journal balances
    const rows = journal.trim().split("\r\n").slice(1).map((l) => l.split(","));
    const sum = (i: number) => rows.reduce((x, r) => x + Math.round(Number(r[i] || 0) * 100), 0);
    expect(sum(5)).toBe(sum(6));
    const all = [...files.values()].map((x) => x.toString("latin1")).join("\n");
    expect(all).not.toContain("v1:secret-cipher");
    expect(all).not.toMatch(/storage_path|public_token_hash|access_token/);
    expect(all).not.toContain("Someone Else");
    expect(files.get("Data/contacts.csv")!.toString()).not.toMatch(/(^|,)tax_id(,|\r)/);
  });

  it("leaves out the audit log and files when asked", async () => {
    const names = [...unzip(await collect(zipStream(exportBooks(a, coA, { includeAudit: false, includeFiles: false })))).keys()];
    expect(names).not.toContain("Audit log.csv");
    expect(names.some((n) => n.startsWith("Files"))).toBe(false);
  });
});
