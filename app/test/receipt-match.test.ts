import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { voidTransaction } from "@/lib/services/accounting";
import { listAttachments, saveAttachment } from "@/lib/services/attachments";
import { createCompany } from "@/lib/services/company";
import { inboundAddress, listInbox, receiveEmail } from "@/lib/services/inbox";
import { createContact } from "@/lib/services/lists";
import { createBill, createExpense } from "@/lib/services/purchases";
import { attachInboxItem, attachReceipt, findReceiptMatches } from "@/lib/services/receipt-match";

let base: BaseDb, me: Db, co: string, vendor: string, bank: string, cat: string, near: string, far: string, bill: string;
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const acct = async (name: string) => (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const spend = (txnDate: string, amountCents: number, payeeId: string | null = null) => createExpense(me, co, { payeeId, paymentAccountId: bank, txnDate, lines: [{ kind: "category", accountId: cat, amountCents }] });
const ids = async (date: string, amountCents = 4250, vendorId: string | null = null) => (await findReceiptMatches(me, co, { amountCents, date, vendorId })).map((m) => m.id);
const expenses = async () => (await me.query<{ n: number }>(`select count(*)::int n from transactions where company_id = $1 and txn_type = 'expense'`, [co])).rows[0].n;

beforeAll(async () => {
  process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-match-"));
  delete process.env.SUPABASE_URL;
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Match Books", timezone: "America/New_York" });
  [bank, cat] = [await acct("Checking"), await acct("Office supplies").catch(() => acct("Software and subscriptions"))];
  vendor = await createContact(me, co, { kind: "vendor", displayName: "Ace Hardware" });
  near = await spend("2026-11-12", 4250);
  far = await spend("2026-11-20", 4250, vendor);
  await spend("2026-12-20", 4250);
  await spend("2026-11-11", 4251);
  bill = await createBill(me, co, { vendorId: vendor, txnDate: "2026-11-10", dueDate: "2026-12-10", lines: [{ kind: "category", accountId: cat, amountCents: 9900 }] });
});

describe("a receipt for something already in the books", () => {
  it("finds the same amount near its date, the vendor's first, and nothing else", async () => {
    expect(await ids("2026-11-11")).toEqual([near, far]);
    expect(await ids("2026-11-11", 4250, vendor)).toEqual([far, near]);
    expect(await ids("2026-11-11", 9900)).toEqual([bill]);
    expect(await ids("2026-11-28")).toEqual([]); // the money never leaves the bank weeks before the receipt
    expect(await ids("not a date")).toEqual([]);
    expect(await ids("2026-11-11", 0)).toEqual([]);
    expect((await findReceiptMatches(me, co, { amountCents: 4250, date: "2026-11-11" }))[0]).toMatchObject({ total_cents: 4250, account: "Checking", has_files: false });
  });

  it("attaches an emailed receipt instead of adding a second expense, once", async () => {
    const { local } = await inboundAddress(me, co);
    const before = await expenses();
    await receiveEmail(base, { to: [`${local}@in.test`], from: "shop@gmail.com", subject: "Receipt", text: "Total: $42.50", messageId: "r1", attachments: [{ name: "r.pdf", bytes: PDF }] });
    const [item] = await listInbox(me, co);
    expect(await attachInboxItem(me, co, item.id, near)).toEqual({ id: near, txn_type: "expense", files: 1 });
    expect(await expenses()).toBe(before);
    expect((await listAttachments(me, co, { transactionId: near })).map((a) => a.file_name)).toEqual(["r.pdf"]);
    expect((await listInbox(me, co, "done"))[0]).toMatchObject({ transaction_id: near, txn_type: "expense" });
    await expect(attachInboxItem(me, co, item.id, far)).rejects.toThrow(/no longer waiting/);
    // the one that still needs a receipt now comes first
    expect(await ids("2026-11-11")).toEqual([far, near]);
  });

  it("attaches a photo, and refuses a voided expense, no photo, or another company's books", async () => {
    const file = await saveAttachment(me, co, { name: "photo.pdf", bytes: PDF }, null);
    await expect(attachReceipt(me, co, far, [])).rejects.toThrow(/photo/);
    expect(await attachReceipt(me, co, far, [file])).toMatchObject({ id: far });
    const gone = await spend("2026-11-12", 7700);
    await voidTransaction(me, co, gone);
    expect(await ids("2026-11-12", 7700)).toEqual([]);
    await expect(attachReceipt(me, co, gone, [file])).rejects.toThrow(/no longer in the books/);
    const them = asUser(base, await makeUser(base));
    const theirs = await createCompany(them, { name: "Other", timezone: "America/New_York" });
    await expect(attachReceipt(them, theirs, far, [file])).rejects.toThrow(/no longer in the books/);
    expect(await findReceiptMatches(them, co, { amountCents: 4250, date: "2026-11-11" })).toEqual([]);
  });
});
