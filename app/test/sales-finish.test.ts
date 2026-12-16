import { beforeAll, describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFDict, PDFPage, PDFRawStream, decodePDFRawStream, type PDFFont } from "pdf-lib";
import { vi } from "vitest";
import fontkit from "@pdf-lib/fontkit";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createInvoice, createPayment, getTransaction, listSales } from "@/lib/services/transactions";
import { closingOverride, deleteTransaction, setClosing, voidTransaction } from "@/lib/services/accounting";
import { docByToken, getCustomer, saveCustomer, saveItem, updateInvoice } from "@/lib/services/sales";
import { docPdfData, publicPdfData, sendInvoice } from "@/lib/services/documents";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { embedFonts, textRuns } from "@/lib/pdf/fonts";
import { aging } from "@/lib/services/report-detail";

// /replica-build, sales finishing: invoice drafts, tax-exempt customers, and a PDF that prints
// every script its fonts cover instead of "?".
let base: BaseDb;
let db: Db;
let co: string;
let cust: string;
let item: string;
const today = "2026-12-04";

const ledgerCount = async (id: string) => Number((await db.query<{ n: number }>(`select count(*)::int n from ledger_entries where transaction_id = $1`, [id])).rows[0].n);
const trialBalance = async () => Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where company_id = $1`, [co])).rows[0].d);
const line = (qty: string, rate: string) => ({ itemId: item, qty, rateCents: rate });

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Finish Books", timezone: "America/Chicago" });
  const income = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  cust = await saveCustomer(db, co, null, { displayName: "Ćurić Paper 🍰", emails: "c@example.test" });
  item = await saveItem(db, co, null, { itemType: "service", name: "Layout", unitPriceCents: "5000", incomeAccountId: income });
});

describe("invoice drafts", () => {
  it("a draft keeps its lines but stays out of the books, balances and open invoices", async () => {
    const id = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: "2027-01-03", lines: [line("3", "5000")] }, { draft: true });
    const t = (await getTransaction(db, co, id, today))!;
    expect(t).toMatchObject({ status: "draft", total_cents: 15000, balance_cents: 0 });
    expect(t.lines).toHaveLength(1);
    expect(await ledgerCount(id)).toBe(0);
    expect((await getCustomer(db, co, cust, today))?.open_cents).toBe(0);
    const checking = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
    await expect(createPayment(db, co, { customerId: cust, txnDate: today, depositToAccountId: checking, amountCents: 100, applications: [{ invoiceId: id, amountCents: 100 }] })).rejects.toThrow(/only has 0/);
    const drafts = await listSales(db, co, { today, status: "draft" });
    expect(drafts.map((r) => r.id)).toContain(id);
    expect((await listSales(db, co, { today, status: "open" })).map((r) => r.id)).not.toContain(id);
    await deleteTransaction(db, co, id);
  });

  it("a draft can't be sent or voided, only finished or deleted; its PDF says DRAFT", async () => {
    const id = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: "2027-01-03", lines: [line("1", "5000")] }, { draft: true });
    await expect(sendInvoice(db, co, id, { to: "c@example.test", subject: "Hi" }, { appUrl: "https://x.test", today, transport: captureTransport() })).rejects.toThrow(/Finish this draft/);
    await expect(voidTransaction(db, co, id)).rejects.toThrow(/Delete it instead/);
    const pdf = (await docPdfData(db, co, id, today))!;
    expect(pdf.status).toBe("DRAFT");
    expect(pdf.balance).toBe("$50.00");
    await deleteTransaction(db, co, id);
    expect(await getTransaction(db, co, id, today)).toBeNull();
  });

  it("saving a draft again keeps it a draft; finishing posts it; a finished invoice can't go back", async () => {
    const id = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: "2027-01-03", lines: [line("1", "5000")] }, { draft: true });
    const upd = { customerId: cust, txnDate: today, dueDate: "2027-01-03", lines: [line("2", "5000")] };
    await updateInvoice(db, co, id, upd, undefined, null, "draft");
    expect(await getTransaction(db, co, id, today)).toMatchObject({ status: "draft", total_cents: 10000, balance_cents: 0 });
    expect(await ledgerCount(id)).toBe(0);
    await updateInvoice(db, co, id, upd, undefined, null);
    expect(await getTransaction(db, co, id, today)).toMatchObject({ status: "open", total_cents: 10000, balance_cents: 10000 });
    expect(await ledgerCount(id)).toBeGreaterThan(0);
    expect(await trialBalance()).toBe(0);
    expect((await getCustomer(db, co, cust, today))?.open_cents).toBe(10000);
    await expect(updateInvoice(db, co, id, upd, undefined, null, "draft")).rejects.toThrow(/can't go back to being a draft/);
    await deleteTransaction(db, co, id);
  });

  it("finishing a draft dated in a closed period needs the closing password", async () => {
    const id = await createInvoice(db, co, { customerId: cust, txnDate: "2026-10-15", dueDate: "2026-11-14", lines: [line("1", "5000")] }, { draft: true });
    await setClosing(db, base, co, { closingDate: "2026-10-31", password: "shut-it" });
    const upd = { customerId: cust, txnDate: "2026-10-15", dueDate: "2026-11-14", lines: [line("1", "5000")] };
    await expect(updateInvoice(db, co, id, upd, undefined, null)).rejects.toThrow(/closed period/);
    expect((await getTransaction(db, co, id, today))?.status).toBe("draft");
    await updateInvoice(db, co, id, upd, await closingOverride(base, co, "shut-it"), null);
    expect((await getTransaction(db, co, id, today))?.status).toBe("open");
    await setClosing(db, base, co, { closingDate: null });
  });
});

describe("tax-exempt customers", () => {
  it("a customer can be marked exempt with a reason and a certificate number; taxable clears them", async () => {
    await expect(saveCustomer(db, co, cust, { displayName: "Ćurić Paper 🍰", taxable: false })).rejects.toThrow(/why this customer is exempt/);
    await saveCustomer(db, co, cust, { displayName: "Ćurić Paper 🍰", taxable: false, taxExemptionReason: "resale", taxExemptionDetails: "  RS-2231  " });
    expect(await getCustomer(db, co, cust, today)).toMatchObject({ taxable: false, tax_exemption_reason: "resale", tax_exemption_details: "RS-2231" });
    await saveCustomer(db, co, cust, { displayName: "Ćurić Paper 🍰", taxable: true, taxExemptionReason: "resale", taxExemptionDetails: "RS-2231" });
    expect(await getCustomer(db, co, cust, today)).toMatchObject({ taxable: true, tax_exemption_reason: null, tax_exemption_details: null });
    await expect(saveCustomer(db, co, cust, { displayName: "Ćurić Paper 🍰", taxable: false, taxExemptionReason: "because" as "resale" })).rejects.toThrow();
  });

  it("a new customer is taxable unless you say otherwise", async () => {
    const c = await saveCustomer(db, co, null, { displayName: "Plain Taxable Co" });
    expect(await getCustomer(db, co, c, today)).toMatchObject({ taxable: true, tax_exemption_reason: null });
  });
});

describe("PDF fonts", () => {
  it("splits text into runs: Noto Sans for letters, Noto Emoji for emoji, ? only for what neither has", async () => {
    const pdf = await PDFDocument.create();
    const f = await embedFonts(pdf, "Ćurić Жλệ € Zoë 🍰 中 👍🏽 ❤️ ok");
    const show = (s: string) => textRuns(s, f.regular, f).map((r) => [r.text, r.font === f.emoji ? "emoji" : r.font === f.regular ? "sans" : "other"]);
    expect(show("Ćurić Жλệ €")).toEqual([["Ćurić Жλệ €", "sans"]]);
    expect(show("Zoë 🍰 中")).toEqual([["Zoë ", "sans"], ["🍰", "emoji"], [" ?", "sans"]]);
    expect(show("👍🏽")).toEqual([["👍🏽", "emoji"]]);
    expect(show("❤️ ok")).toEqual([["❤️", "emoji"], [" ok", "sans"]]);
    // a variation selector the letter font doesn't have is dropped, not drawn as a box
    expect(show(`x${String.fromCodePoint(0xfe0f)}`)).toEqual([["x", "sans"]]);
    expect(show("")).toEqual([]);
  });

  it("an invoice PDF embeds Noto Sans and Noto Emoji, not the standard fonts", async () => {
    const id = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: "2027-01-03", lines: [{ ...line("1", "5000"), description: "Ünïcode Øresund, Ελληνικά, Кириллица 🍰👍🏽" }] });
    const bytes = await renderDocPdf((await docPdfData(db, co, id, today))!);
    const doc = await PDFDocument.load(bytes);
    const names = doc.context.enumerateIndirectObjects()
      .map(([, o]) => o)
      .filter((o): o is PDFDict => o instanceof PDFDict && o.get(PDFName.of("Type")) === PDFName.of("Font") && !!o.get(PDFName.of("BaseFont")))
      .map((o) => String(o.get(PDFName.of("BaseFont"))));
    expect(names.some((n) => /NotoSans/.test(n))).toBe(true);
    expect(names.some((n) => /NotoEmoji/.test(n))).toBe(true);
    expect(names.some((n) => /Helvetica/.test(n))).toBe(false);
    // the fonts inside the PDF really have outlines for these letters (pdf-lib's own subsetting
    // kept the names but dropped most glyphs, so the page printed blank gaps)
    const programs = doc.context.enumerateIndirectObjects()
      .map(([, o]) => o)
      .filter((o): o is PDFDict => o instanceof PDFDict && o.get(PDFName.of("Type")) === PDFName.of("FontDescriptor"))
      .map((d) => doc.context.lookup(d.get(PDFName.of("FontFile2"))) as PDFRawStream)
      .map((o) => fontkit.create(Buffer.from(decodePDFRawStream(o).decode())));
    expect(programs.length).toBe(3);
    const drawn = (ch: string) => programs.some((f) => f.hasGlyphForCodePoint(ch.codePointAt(0)!) && f.glyphForCodePoint(ch.codePointAt(0)!).path.toSVG().length > 0);
    for (const ch of ["J", "u", "n", "1", "0", "Ć", "Ø", "λ", "К", "🍰"]) expect(drawn(ch), ch).toBe(true);
    await deleteTransaction(db, co, id);
  });
});

// /replica-test: bugs found testing drafts and the PDF
describe("sales finishing edges", () => {
  it("BUG-029: the A/R aging report leaves out drafts; finishing one brings it in", async () => {
    const id = await createInvoice(db, co, { customerId: cust, txnDate: "2026-11-01", dueDate: "2026-11-15", lines: [line("7", "5000")] }, { draft: true });
    const owed = async () => (await aging(db, co, "ar", today)).contacts.find((c) => c.contact_id === cust)?.docs.find((d) => d.id === id)?.open_cents ?? 0;
    expect(await owed()).toBe(0);
    await updateInvoice(db, co, id, { customerId: cust, txnDate: "2026-11-01", dueDate: "2026-11-15", lines: [line("7", "5000")] }, undefined, null);
    expect(await owed()).toBe(35000);
    await deleteTransaction(db, co, id);
  });

  it("BUG-030: a 4,000-character unbroken description renders in seconds, not minutes", async () => {
    const base = { kind: "Invoice" as const, number: "1", company: { name: "Co", address: [] }, customer: { name: "C", address: [] }, date: "12/04/2026", total: "$1.00" };
    const line1 = { qty: "1", rate: "$1.00", amount: "$1.00" };
    let t = Date.now();
    await renderDocPdf({ ...base, lines: [{ ...line1, description: "Ø".repeat(4000) }] });
    expect(Date.now() - t).toBeLessThan(3000);
    // as much as a saved invoice holds: 500 lines of 4,000 characters, words with the odd emoji,
    // and unbroken runs
    t = Date.now();
    await renderDocPdf({ ...base, lines: Array.from({ length: 500 }, (_, i) => ({ ...line1, description: i % 2 ? `${"word ".repeat(49)}🍰 `.repeat(16) : "Ø".repeat(4000) })) });
    expect(Date.now() - t).toBeLessThan(20000);
  }, 120000);

  it("BUG-032: long names and addresses in the header wrap inside their blocks, never over the title, the facts or off the page", async () => {
    const drawn: { text: string; x: number; right: number }[] = [];
    const real = PDFPage.prototype.drawText;
    const spy = vi.spyOn(PDFPage.prototype, "drawText").mockImplementation(function (this: PDFPage, text, o) {
      const font = o!.font as PDFFont;
      drawn.push({ text, x: o!.x!, right: o!.x! + font.widthOfTextAtSize(text, o!.size!) });
      return real.call(this, text, o);
    });
    try {
      await renderDocPdf({
        kind: "Invoice", number: "1009", date: "12/04/2026", dueDate: "01/03/2027", terms: "Net 30", total: "$1.00",
        company: { name: "W".repeat(60), address: ["X".repeat(100)], email: "a".repeat(60) + "@example.test" },
        customer: { name: `Ünïcode${"Ø".repeat(44)}🙂ABCDEFGH`, address: ["Y".repeat(100), "Short street"] },
        lines: [{ description: "Design", qty: "1", rate: "$1.00", amount: "$1.00" }],
      });
    } finally {
      spy.mockRestore();
    }
    const W = 612, M = 48;
    // nothing past the right margin
    for (const d of drawn) expect(d.right, d.text).toBeLessThanOrEqual(W - M + 0.5);
    // the left-hand blocks (company, Bill to) stop short of the right-hand column (title, Number/Date/Terms)
    const factsLeft = W - M - 150;
    for (const d of drawn.filter((d) => d.x < factsLeft - 50)) expect(d.right, d.text).toBeLessThanOrEqual(factsLeft - 8);
    // and nothing was dropped: every character of the long name is drawn somewhere
    expect(drawn.map((d) => d.text).join("")).toContain("ABCDEFGH");
  });
});


describe("an invoice titled Statement", () => {
  it("keeps the books the same; the page, PDF, email and customer link say Statement", async () => {
    const id = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: "2027-01-03", lines: [line("2", "5000")], docTitle: "statement" });
    const t = (await getTransaction(db, co, id, today))!;
    expect(t).toMatchObject({ txn_type: "invoice", doc_title: "statement", total_cents: 10000, balance_cents: 10000 });
    expect((await docPdfData(db, co, id, today))!.kind).toBe("Statement");

    const mail = captureTransport();
    await sendInvoice(db, co, id, { to: "c@example.test", subject: "Statement" }, { appUrl: "https://x.test", today, transport: mail });
    expect(mail.sent[0].text).toMatch(/^Statement /m);
    expect(mail.sent[0].html).toContain("View the statement");
    expect(mail.sent[0].attachments?.[0].name).toMatch(/^Statement-/);
    const pub = (await docByToken(base, (mail.sent[0].text.match(/\/pay\/([A-Za-z0-9_-]+)/) ?? [])[1]))!;
    expect(pub.doc_title).toBe("statement");
    expect((await publicPdfData(pub)).kind).toBe("Statement");

    // an edit that doesn't say keeps the title; choosing Invoice puts it back
    const edit = { customerId: cust, txnDate: today, dueDate: "2027-01-03", lines: [line("2", "5000")] };
    await updateInvoice(db, co, id, edit);
    expect((await getTransaction(db, co, id, today))!.doc_title).toBe("statement");
    await updateInvoice(db, co, id, { ...edit, docTitle: "invoice" });
    expect((await getTransaction(db, co, id, today))!.doc_title).toBe("invoice");
    expect((await docPdfData(db, co, id, today))!.kind).toBe("Invoice");
    await updateInvoice(db, co, id, { ...edit, docTitle: "statement" });
    expect((await getTransaction(db, co, id, today))!.doc_title).toBe("statement");
  });
});
