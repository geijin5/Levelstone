import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument, PDFName, PDFStream } from "pdf-lib";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createInvoice } from "@/lib/services/transactions";
import { docByToken, saveCustomer, saveItem } from "@/lib/services/sales";
import { docPdfData, publicPdfData, sendInvoice } from "@/lib/services/documents";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { checkLogo, loadLogo, removeCompanyLogo, saveCompanyLogo } from "@/lib/services/logo";
import { fromWithName } from "@/lib/email/transport";

// a real 1 × 1 PNG, and a file that only starts like one
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const FAKE_PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const today = "2026-12-02";

let base: BaseDb;
let db: Db;
let co: string;
let inv: string;
let filesDir: string;
// one fake mailer for the file: its message ids must stay unique, as a real provider's are
const t = captureTransport();

const logoPath = async () => (await base.query<{ logo_path: string | null }>(`select logo_path from companies where id = $1`, [co])).rows[0].logo_path;
const stored = (p: string) => fs.existsSync(path.join(filesDir, p));
/** how many image objects a PDF holds (a PNG with transparency is two: the picture and its mask) */
const imagesIn = async (pdf: Uint8Array) => {
  const doc = await PDFDocument.load(pdf);
  return doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")).length;
};

beforeAll(async () => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), "logo-files-"));
  process.env.FILES_DIR = filesDir;
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: `Joe's "Best" Plumbing`, timezone: "America/Chicago" });
  const income = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  const cust = await saveCustomer(db, co, null, { displayName: "Ann", emails: "ann@example.test" });
  const item = await saveItem(db, co, null, { itemType: "service", name: "Repair", unitPriceCents: "5000", incomeAccountId: income });
  inv = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: "2027-01-01", lines: [{ itemId: item, qty: "1", rateCents: "5000" }] });
});

describe("the From line", () => {
  it("puts the business name on the verified address", () => {
    expect(fromWithName("Levelstone <books@levelstone.example>", "Joe's Plumbing via Levelstone")).toBe(`"Joe's Plumbing via Levelstone" <books@levelstone.example>`);
    expect(fromWithName("books@levelstone.example", "Joe via Levelstone")).toBe(`"Joe via Levelstone" <books@levelstone.example>`);
    expect(fromWithName("Levelstone <books@levelstone.example>", undefined)).toBe("Levelstone <books@levelstone.example>");
  });

  it("a business name can't change the address or add a header", () => {
    const f = fromWithName("Levelstone <books@levelstone.example>", `Evil "x" <evil@bad.example>\r\nBcc: a@b.example`);
    expect(f.endsWith("<books@levelstone.example>")).toBe(true);
    expect(f).not.toMatch(/[\r\n]/);
    expect(f.match(/</g)).toHaveLength(1);
    expect(f.slice(1, -"<books@levelstone.example>".length - 2)).not.toContain('"');
  });
});

describe("company logo", () => {
  it("accepts PNG and refuses anything else", async () => {
    expect(await checkLogo(PNG, "logo.png")).toBe("image/png");
    await expect(checkLogo(FAKE_PNG, "logo.png")).rejects.toThrow(/couldn't be read/);
    await expect(checkLogo(Buffer.from("<svg></svg>"), "logo.svg")).rejects.toThrow(/PNG or JPEG/);
    await expect(checkLogo(Buffer.alloc(600 * 1024, 1), "big.png")).rejects.toThrow(/500 KB/);
  });

  it("without a logo, the invoice still sends, from the business's name", async () => {
    const n = t.sent.length;
    await sendInvoice(db, co, inv, { to: "ann@example.test", subject: "Invoice" }, { appUrl: "https://x.example", today, transport: t });
    const m = t.sent[n];
    expect(m.fromName).toBe(`Joe's "Best" Plumbing via Levelstone`);
    expect(m.attachments).toHaveLength(1);
    expect(m.html).not.toContain("cid:logo");
    expect(await imagesIn(m.attachments![0].content)).toBe(0);
  });

  it("saves, goes on the email, the PDF and the customer's PDF, and replaces the old file", async () => {
    await saveCompanyLogo(db, co, { bytes: PNG, name: "logo.png" });
    const first = (await logoPath())!;
    expect(first.startsWith(`${co}/`)).toBe(true);
    expect(stored(first)).toBe(true);

    const n = t.sent.length;
    await sendInvoice(db, co, inv, { to: "ann@example.test", subject: "Invoice" }, { appUrl: "https://x.example", today, transport: t });
    const m = t.sent[n];
    expect(m.html).toContain(`<img src="cid:logo"`);
    const img = m.attachments!.find((a) => a.contentId === "logo")!;
    expect(img.contentType).toBe("image/png");
    expect(Buffer.from(img.content).equals(PNG)).toBe(true);
    expect(await imagesIn(m.attachments!.find((a) => a.contentType === "application/pdf")!.content)).toBeGreaterThan(0);

    const own = (await docPdfData(db, co, inv, today))!;
    expect(own.company.logo?.mime).toBe("image/png");
    const token = (m.text.match(/\/pay\/([A-Za-z0-9_-]+)/) ?? [])[1];
    const pub = await publicPdfData((await docByToken(base, token))!);
    expect(await imagesIn(await renderDocPdf(pub))).toBeGreaterThan(0);

    await saveCompanyLogo(db, co, { bytes: PNG, name: "again.png" });
    const second = (await logoPath())!;
    expect(second).not.toBe(first);
    expect(stored(first)).toBe(false);
    expect(stored(second)).toBe(true);
  });

  it("a logo missing from storage is left out; the invoice still goes", async () => {
    fs.rmSync(path.join(filesDir, (await logoPath())!));
    expect(await loadLogo(await logoPath())).toBeNull();
    const n = t.sent.length;
    await sendInvoice(db, co, inv, { to: "ann@example.test", subject: "Invoice" }, { appUrl: "https://x.example", today, transport: t });
    expect(t.sent).toHaveLength(n + 1);
    expect(t.sent[n].html).not.toContain("cid:logo");
  });

  it("only an admin can change it", async () => {
    const id = await makeUser(base, "staff@example.test");
    await base.query(`insert into company_members (company_id, user_id, role) values ($1, $2, 'standard')`, [co, id]);
    const staff = asUser(base, id);
    const before = await logoPath();
    const filesBefore = fs.readdirSync(path.join(filesDir, co)).length;
    await expect(saveCompanyLogo(staff, co, { bytes: PNG })).rejects.toThrow(/Only an admin/);
    await expect(removeCompanyLogo(staff, co)).rejects.toThrow(/Only an admin/);
    expect(await logoPath()).toBe(before);
    expect(fs.readdirSync(path.join(filesDir, co)).length).toBe(filesBefore); // the refused upload was cleaned up
  });

  it("removes", async () => {
    await saveCompanyLogo(db, co, { bytes: PNG });
    const p = (await logoPath())!;
    await removeCompanyLogo(db, co);
    expect(await logoPath()).toBeNull();
    expect(stored(p)).toBe(false);
  });
});
