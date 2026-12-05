import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { acceptLocalUpload, cleanName, finishUpload, listAttachments, startUpload } from "@/lib/services/attachments";

// /replica-test, attachments finishing: BUG-034 (long names lose their extension) and BUG-035
// (junk sizes get the wrong message). The route half of BUG-035 is in e2e/attachments-finish-edges.
let base: BaseDb;
let a: Db;
let co: string;
const tokenOf = (url: string) => new URL(url, "http://x").searchParams.get("token")!;
const stream = (bytes: Buffer) => new Blob([new Uint8Array(bytes)]).stream();

beforeAll(async () => {
  process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-files-"));
  delete process.env.SUPABASE_URL;
  base = await freshDb();
  a = asUser(base, await makeUser(base));
  co = await createCompany(a, { name: "Edges", timezone: "America/Chicago" });
});

describe("BUG-034 long file names", () => {
  it("a name over the limit is shortened in the middle and keeps its extension", () => {
    const n = cleanName(`Quarterly-statement-${"x".repeat(240)}.pdf`);
    expect(n.length).toBeLessThanOrEqual(200);
    expect(n.startsWith("Quarterly-statement-")).toBe(true);
    expect(n.endsWith(".pdf")).toBe(true);
    // short names, names without an extension and dot-names are as before
    expect(cleanName("receipt.pdf")).toBe("receipt.pdf");
    expect(cleanName("y".repeat(250))).toHaveLength(200);
    expect(cleanName("")).toBe("file");
  });

  it("a spreadsheet with a 230-character name is accepted, as a spreadsheet", async () => {
    const csv = Buffer.from("date,amount\n2026-12-01,4.50\n");
    const s = await startUpload(a, co, { name: `Bank-${"y".repeat(225)}.csv`, size: csv.length });
    await acceptLocalUpload(base, s.id, tokenOf(s.upload.url), stream(csv));
    await finishUpload(a, co, s.id, null);
    const row = (await listAttachments(a, co)).find((r) => r.id === s.id)!;
    expect(row.mime_type).toBe("text/csv");
    expect(row.file_name.endsWith(".csv")).toBe(true);
  });
});

describe("BUG-035 sizes that aren't a file's size", () => {
  it("too big to count says too large; a fraction or text says choose a file, not 'empty'", async () => {
    await expect(startUpload(a, co, { name: "a.pdf", size: 1e20 })).rejects.toThrow(/larger than 25 MB/);
    await expect(startUpload(a, co, { name: "a.pdf", size: 1.5 })).rejects.toThrow(/Choose a file/);
    await expect(startUpload(a, co, { name: "a.pdf", size: Number.NaN })).rejects.toThrow(/Choose a file/);
    await expect(startUpload(a, co, { name: "a.pdf", size: 0 })).rejects.toThrow(/empty/);
  });
});
