import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { cleanName, deleteAttachment, linkAttachment, listAttachments, openAttachment, saveAttachment, sniff } from "@/lib/services/attachments";
import { searchBooks } from "@/lib/services/search";

let base: BaseDb;
let a: Db;
let b: Db;
let coA: string;
let coB: string;
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

beforeAll(async () => {
  process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-files-"));
  delete process.env.SUPABASE_URL;
  base = await freshDb();
  a = asUser(base, await makeUser(base));
  b = asUser(base, await makeUser(base));
  coA = await createCompany(a, { name: "Files A", timezone: "America/Chicago" });
  coB = await createCompany(b, { name: "Files B", timezone: "America/Chicago" });
});

describe("attachments (S52)", () => {
  it("knows a file by its bytes, not its name", () => {
    expect(sniff("x.pdf", Buffer.from("%PDF-1.7\n"))).toBe("application/pdf");
    expect(sniff("x.pdf", Buffer.from("<html><script>"))).toBeNull();
    expect(sniff("photo.jpg", PNG)).toBe("image/png");
    expect(sniff("a.csv", Buffer.from("date,amount\n2026-12-01,4.50\n"))).toBe("text/csv");
    expect(sniff("a.csv", Buffer.from([0x4d, 0x5a, 0x00, 0x01]))).toBeNull(); // an .exe renamed
    expect(sniff("a.xlsx", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14]))).toMatch(/spreadsheetml/);
    expect(cleanName('C:\Users\me\\"receipt"\u0000.pdf')).toBe("receipt.pdf");
  });

  it("refuses an empty or disguised file on the server, and stores nothing", async () => {
    await expect(saveAttachment(a, coA, { name: "a.pdf", bytes: Buffer.alloc(0) }, null)).rejects.toThrow(/empty/);
    await expect(saveAttachment(a, coA, { name: "a.pdf", bytes: Buffer.from("<html>") }, null)).rejects.toThrow(/isn't supported/);
    expect(await listAttachments(a, coA)).toHaveLength(0);
  });

  it("keeps a file for its own company only, and deleting removes the blob", async () => {
    const id = await saveAttachment(a, coA, { name: "logo.png", bytes: PNG }, null);
    const [row] = await listAttachments(a, coA);
    expect(row.added_on).toMatch(/^\d{4}-\d{2}-\d{2}$/); // BUG-016: a date in the company's zone, not a Date object
    const got = await openAttachment(a, coA, id);
    expect(got && "bytes" in got.body && got.body.bytes.equals(PNG)).toBe(true);
    expect(await openAttachment(b, coB, id)).toBeNull();
    expect(await openAttachment(b, coA, id)).toBeNull(); // RLS, even naming the other company
    await expect(deleteAttachment(b, coA, id)).rejects.toThrow(/no longer exists/);
    await deleteAttachment(a, coA, id);
    expect(fs.existsSync(path.join(process.env.FILES_DIR!, coA, id))).toBe(false);
  });

  it("a receipt uploaded first is attached later, found by its amount", async () => {
    const bank = (await a.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'bank' limit 1`, [coA])).rows[0]?.id
      ?? (await a.query<{ id: string }>(`insert into accounts (company_id, name, account_type, detail_type) values ($1,'Checking','bank','checking') returning id`, [coA])).rows[0].id;
    const txn = (await a.query<{ id: string }>(
      `insert into transactions (company_id, txn_type, txn_date, account_id, subtotal_cents, total_cents, balance_cents, status) values ($1,'expense','2026-12-01',$2,4218,4218,0,'closed') returning id`, [coA, bank],
    )).rows[0].id;
    const file = await saveAttachment(a, coA, { name: "receipt.png", bytes: PNG }, null);
    expect((await listAttachments(a, coA, { unlinked: true })).map((r) => r.id)).toContain(file);
    const hits = (await searchBooks(a, coA, "42.18")).find((g) => g.key === "transactions")!.hits;
    expect(hits.map((h) => h.id)).toEqual([txn]);
    await linkAttachment(a, coA, file, txn);
    expect((await listAttachments(a, coA, { unlinked: true })).map((r) => r.id)).not.toContain(file);
    expect((await listAttachments(a, coA, { transactionId: txn })).map((r) => r.id)).toEqual([file]);
    await expect(linkAttachment(b, coB, file, txn)).rejects.toThrow(/no longer exists/);
  });
});
