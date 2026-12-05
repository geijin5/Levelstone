import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { acceptLocalUpload, attachFiles, finishUpload, linkAttachment, listAttachments, openAttachment, startUpload, sweepPendingUploads } from "@/lib/services/attachments";
import { peekFile, signUpload } from "@/lib/storage/files";
import { saveRegisterRow } from "@/lib/services/register-edit";

// /replica-build, attachments finishing: direct uploads (start, send the bytes, finish), files
// added to a form before it's saved, and the daily sweep of uploads that never finished.
let base: BaseDb;
let a: Db;
let b: Db;
let coA: string;
let coB: string;
let txn: string;
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const tokenOf = (url: string) => new URL(url, "http://x").searchParams.get("token")!;
const stream = (bytes: Buffer) => new Blob([new Uint8Array(bytes)]).stream();

/** start, send the bytes through the local route's service, finish */
async function upload(db: Db, co: string, name: string, bytes: Buffer, transactionId: string | null = null, declared = bytes.length) {
  const s = await startUpload(db, co, { name, size: declared, transactionId });
  await acceptLocalUpload(base, s.id, tokenOf(s.upload.url), stream(bytes));
  return finishUpload(db, co, s.id, transactionId);
}

beforeAll(async () => {
  process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-files-"));
  delete process.env.SUPABASE_URL;
  base = await freshDb();
  a = asUser(base, await makeUser(base));
  b = asUser(base, await makeUser(base));
  coA = await createCompany(a, { name: "Upload A", timezone: "America/Chicago" });
  coB = await createCompany(b, { name: "Upload B", timezone: "America/Chicago" });
  const acct = async (n: string) => (await a.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [coA, n])).rows[0].id;
  txn = await saveRegisterRow(a, coA, await acct("Checking"), null, { date: "2026-11-01", otherAccountId: await acct("Rent"), decreaseCents: 100 });
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

describe("direct uploads", () => {
  it("a file goes start → bytes → finish, and is attached as it finishes", async () => {
    const id = await upload(a, coA, "receipt.png", PNG, txn);
    const rows = await listAttachments(a, coA, { transactionId: txn });
    expect(rows.map((r) => [r.id, r.mime_type, r.size_bytes])).toEqual([[id, "image/png", PNG.length]]);
    const opened = await openAttachment(a, coA, id);
    expect("bytes" in opened!.body && opened!.body.bytes.equals(PNG)).toBe(true);
  });

  it("until it finishes, a file is listed nowhere, can't be opened, linked or attached", async () => {
    const s = await startUpload(a, coA, { name: "half.png", size: PNG.length });
    expect((await listAttachments(a, coA)).map((r) => r.id)).not.toContain(s.id);
    expect(await openAttachment(a, coA, s.id)).toBeNull();
    await expect(linkAttachment(a, coA, s.id, txn)).rejects.toThrow(/no longer exists/);
    expect(await attachFiles(a, coA, [s.id], txn)).toBe(0);
    // finishing before the bytes arrive leaves it waiting
    await expect(finishUpload(a, coA, s.id, null)).rejects.toThrow(/didn't arrive/);
    await acceptLocalUpload(base, s.id, tokenOf(s.upload.url), stream(PNG));
    expect(await finishUpload(a, coA, s.id, null)).toBe(s.id);
  });

  it("over 25 MB is refused before sending; more bytes than declared, a wrong token or a second send are refused", async () => {
    await expect(startUpload(a, coA, { name: "big.pdf", size: 25 * 1024 * 1024 + 1 })).rejects.toThrow(/larger than 25 MB/);
    await expect(startUpload(a, coA, { name: "none.pdf", size: 0 })).rejects.toThrow(/empty/);
    const s = await startUpload(a, coA, { name: "liar.png", size: 4 });
    await expect(acceptLocalUpload(base, s.id, "not-the-token", stream(PNG))).rejects.toThrow(/expired/);
    await expect(acceptLocalUpload(base, s.id, tokenOf(s.upload.url), stream(PNG))).rejects.toThrow(/bigger than it said/);
    expect(await peekFile(`${coA}/${s.id}`)).toBeNull(); // the partial file is gone
    const ok = await startUpload(a, coA, { name: "once.png", size: PNG.length });
    await acceptLocalUpload(base, ok.id, tokenOf(ok.upload.url), stream(PNG));
    await expect(acceptLocalUpload(base, ok.id, tokenOf(ok.upload.url), stream(PNG))).rejects.toThrow(/already sent/);
  });

  it("what arrives is checked by its bytes: a page renamed .png is deleted, row and file", async () => {
    const page = Buffer.from("<html><script>x</script>");
    const s = await startUpload(a, coA, { name: "fake.png", size: page.length });
    await acceptLocalUpload(base, s.id, tokenOf(s.upload.url), stream(page));
    await expect(finishUpload(a, coA, s.id, null)).rejects.toThrow(/isn't supported/);
    expect((await a.query(`select 1 from attachments where id = $1`, [s.id])).rows).toHaveLength(0);
    expect(await peekFile(`${coA}/${s.id}`)).toBeNull();
  });

  it("another company can't start onto your transaction, finish your upload or attach your files", async () => {
    await expect(startUpload(b, coB, { name: "x.png", size: 8, transactionId: txn })).rejects.toThrow(/no longer exists/);
    const s = await startUpload(a, coA, { name: "mine.png", size: PNG.length });
    await acceptLocalUpload(base, s.id, tokenOf(s.upload.url), stream(PNG));
    await expect(finishUpload(b, coB, s.id, null)).rejects.toThrow(/expired/);
    await finishUpload(a, coA, s.id, null);
    const accB = async (n: string) => (await b.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [coB, n])).rows[0].id;
    const theirTxn = await saveRegisterRow(b, coB, await accB("Checking"), null, { date: "2026-11-01", otherAccountId: await accB("Rent"), decreaseCents: 100 });
    expect(await attachFiles(b, coB, [s.id], theirTxn)).toBe(0);
  });

  it("files from an unsaved form attach to what it saved; junk and repeats are ignored", async () => {
    const f1 = await upload(a, coA, "one.png", PNG);
    const f2 = await upload(a, coA, "two.png", PNG);
    expect(await attachFiles(a, coA, [f1, f2, f1, "not-an-id"], txn)).toBe(2);
    expect(await attachFiles(a, coA, [f1], txn)).toBe(0); // already attached
    expect((await listAttachments(a, coA, { transactionId: txn })).map((r) => r.id)).toEqual(expect.arrayContaining([f1, f2]));
  });

  it("the daily sweep removes uploads started over a day ago and never finished, and nothing else", async () => {
    const old = await startUpload(a, coA, { name: "stale.png", size: PNG.length });
    await acceptLocalUpload(base, old.id, tokenOf(old.upload.url), stream(PNG));
    const fresh = await startUpload(a, coA, { name: "fresh.png", size: PNG.length });
    await base.query(`update attachments set created_at = now() - interval '2 days' where id = $1`, [old.id]);
    const before = (await listAttachments(a, coA)).length;
    expect(await sweepPendingUploads(base)).toBe(1);
    expect((await base.query<{ id: string }>(`select id from attachments where id = any($1::uuid[])`, [[old.id, fresh.id]])).rows.map((r) => r.id)).toEqual([fresh.id]);
    expect(await peekFile(`${coA}/${old.id}`)).toBeNull();
    expect((await listAttachments(a, coA)).length).toBe(before);
  });
});

describe("Supabase Storage driver (your bucket; checked against its public REST API shapes)", () => {
  it("signs an upload URL on your project and reads back the first bytes and total size", async () => {
    process.env.SUPABASE_URL = "https://proj.example.test/";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.includes("/object/upload/sign/")) return new Response(JSON.stringify({ url: "/object/upload/sign/attachments/a/b?token=t" }), { status: 200 });
      return new Response(PNG, { status: 206, headers: { "content-range": "bytes 0-15/9000000" } });
    }));
    const p = "11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222";
    const up = await signUpload(p, "/local");
    expect(up).toEqual({ url: "https://proj.example.test/storage/v1/object/upload/sign/attachments/a/b?token=t", method: "PUT", headers: { "x-upsert": "false" } });
    expect(calls[0].url).toBe(`https://proj.example.test/storage/v1/object/upload/sign/attachments/${p}`);
    expect((calls[0].init!.headers as Record<string, string>).Authorization).toBe("Bearer service-key");
    const got = await peekFile(p);
    expect(got).toEqual({ head: PNG, size: 9_000_000 });
    expect((calls[1].init!.headers as Record<string, string>).Range).toBe("bytes=0-8191");
  });
});
