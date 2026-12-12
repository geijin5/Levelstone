import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact } from "@/lib/services/lists";
import { fromPostmark, guessAmount, guessDate, inboundAddress, inboxCount, inboxToTransaction, listInbox, receiveEmail, setInboxStatus } from "@/lib/services/inbox";
import { listAttachments } from "@/lib/services/attachments";

// Email in: a private address per company; mail lands in the inbox with its files and guesses,
// and becomes an expense or bill with the files attached.

let base: BaseDb, me: Db, co: string, local: string, vendor: string;
const acct = async (name: string) => (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

beforeAll(async () => {
  process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-inbox-"));
  delete process.env.SUPABASE_URL;
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Inbox Books", timezone: "America/New_York" });
  local = (await inboundAddress(me, co)).local;
  vendor = await createContact(me, co, { kind: "vendor", displayName: "Ace Hardware", email: "orders@acehardware.test" });
});

describe("email in", () => {
  it("guesses amounts and dates", () => {
    expect(guessAmount("Subtotal $10.00\nTax $0.80\nTotal: $1,010.80")).toBe(101080);
    expect(guessAmount("You paid $25 for 2 items costing $12.50")).toBe(2500);
    expect(guessAmount("no money here")).toBeNull();
    expect(guessDate("Invoice date: Nov 30, 2026")).toBe("2026-11-30");
    expect(guessDate("on 12/03/2026")).toBe("2026-12-03");
  });

  it("keeps one address per company", async () => {
    expect((await inboundAddress(me, co)).local).toBe(local);
    expect(local).toMatch(/^[a-z0-9]{6,40}$/);
  });

  it("files mail into the right inbox, with its files, a vendor guess and an amount; ignores repeats and strangers", async () => {
    const mail = fromPostmark({
      FromFull: { Email: "Billing@AceHardware.test", Name: "Ace Billing" }, ToFull: [{ Email: `${local}+receipts@in.example.test` }],
      Subject: "Your receipt", TextBody: "Thanks! Order date 11/28/2026. Total: $86.40", MessageID: "m-1",
      Attachments: [{ Name: "receipt.pdf", ContentType: "application/pdf", Content: PDF.toString("base64") }, { Name: "evil.exe", Content: "TVo=" }],
    });
    expect(await receiveEmail(base, mail)).toMatchObject({ status: "saved", files: 1 });
    expect(await receiveEmail(base, mail)).toMatchObject({ status: "duplicate" });
    expect(await receiveEmail(base, { ...mail, to: ["nobody@in.example.test"], messageId: "m-2" })).toEqual({ status: "unknown_address" });
    const [item] = await listInbox(me, co);
    expect(item).toMatchObject({ from_email: "billing@acehardware.test", amount_guess_cents: 8640, date_guess: "2026-11-28", vendor_guess_id: vendor, status: "new" });
    expect(item.files.map((f) => f.file_name)).toEqual(["receipt.pdf"]);
    expect(await inboxCount(me, co)).toBe(1);
  });

  it("can receive through a mailbox you already have, at you+<random>@", async () => {
    process.env.INBOUND_EMAIL_MAILBOX = "Me@Shop.test";
    process.env.INBOUND_EMAIL_DOMAIN = "in.example.test";
    try {
      expect((await inboundAddress(me, co)).address).toBe(`me+${local}@shop.test`);
      const mail = { from: "a@b.test", subject: "Via Gmail", attachments: [] };
      for (const [i, to] of [`me@shop.test`, `you+${local}@shop.test`, `me+${local}@other.test`, "me+@shop.test"].entries()) {
        expect(await receiveEmail(base, { ...mail, to: [to], messageId: `g-${i}` })).toEqual({ status: "unknown_address" });
      }
      const r = await receiveEmail(base, { ...mail, to: [`me+${local}@shop.test`], messageId: "g-ok" });
      expect(r.status).toBe("saved");
      await setInboxStatus(me, co, r.itemId!, "dismissed");
    } finally {
      delete process.env.INBOUND_EMAIL_MAILBOX;
      delete process.env.INBOUND_EMAIL_DOMAIN;
    }
  });

  it("becomes an expense with the file attached, once", async () => {
    const [item] = await listInbox(me, co);
    const r = await inboxToTransaction(me, co, item.id, { kind: "expense", vendorId: vendor, txnDate: "2026-11-28", paymentAccountId: await acct("Checking"), accountId: await acct("Office supplies"), amountCents: 8640 });
    expect(r.kind).toBe("expense");
    expect((await listAttachments(me, co, { transactionId: r.id })).map((a) => a.file_name)).toEqual(["receipt.pdf"]);
    expect((await listInbox(me, co, "done"))[0]).toMatchObject({ transaction_id: r.id, txn_type: "expense" });
    await expect(inboxToTransaction(me, co, item.id, { kind: "expense", txnDate: "2026-11-28", paymentAccountId: await acct("Checking"), accountId: await acct("Office supplies"), amountCents: 1 })).rejects.toThrow(/already added/);
  });

  it("a bill needs a vendor; dismissing and restoring works", async () => {
    await receiveEmail(base, { to: [`${local}@in.example.test`], from: "x@y.test", subject: "Statement", text: "", messageId: "m-3", attachments: [] });
    const item = (await listInbox(me, co)).find((i) => i.subject === "Statement")!;
    await expect(inboxToTransaction(me, co, item.id, { kind: "bill", txnDate: "2026-12-01", accountId: await acct("Office supplies"), amountCents: 100 })).rejects.toThrow(/vendor/);
    await setInboxStatus(me, co, item.id, "dismissed");
    expect(await inboxCount(me, co)).toBe(0);
    await setInboxStatus(me, co, item.id, "new");
    const bill = await inboxToTransaction(me, co, item.id, { kind: "bill", vendorId: vendor, txnDate: "2026-12-01", dueDate: "2026-12-31", accountId: await acct("Office supplies"), amountCents: 100 });
    expect(bill.kind).toBe("bill");
  });
});
