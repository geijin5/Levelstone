import http from "node:http";
import type { AddressInfo } from "node:net";
import Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createExpense, saveVendor } from "@/lib/services/purchases";
import { readReceipt, ReceiptUnreadable, type RawReading } from "@/lib/receipts/read";
import { cleanReading, matchVendor, suggestFromReceipt } from "@/lib/receipts/suggest";

const today = "2026-12-11";
const raw = (o: Partial<RawReading> = {}): RawReading => ({ is_receipt: true, merchant: "Lowe's #1234", date: "2026-12-10", total: "1,234.56", currency: "USD", ...o });

describe("what a reading may fill in", () => {
  it("keeps what makes sense and drops what doesn't", () => {
    expect(cleanReading(raw(), today)).toEqual({ merchant: "Lowe's #1234", totalCents: 123456, date: "2026-12-10", note: null });
    for (const total of ["-5.00", "0", "0.00", "12.345", "about 9", "", null]) expect(cleanReading(raw({ total }), today).totalCents).toBeNull();
    for (const date of ["2026-02-30", "12/10/2026", "2036-12-10", "2016-12-10", null]) expect(cleanReading(raw({ date }), today).date).toBeNull();
    expect(cleanReading(raw({ currency: "CAD" }), today)).toMatchObject({ totalCents: null, note: expect.stringContaining("CAD") });
    expect(cleanReading(raw({ is_receipt: false }), today)).toMatchObject({ merchant: null, totalCents: null, date: null });
  });

  it("finds the vendor whatever the receipt adds to the name, and doesn't guess between two", () => {
    const v = [{ name: "Lowes" }, { name: "Home Depot" }, { name: "Shell North" }, { name: "Shell South" }, { name: "A" }];
    expect(matchVendor("LOWE'S #1234", v)?.name).toBe("Lowes");
    expect(matchVendor("The Home Depot, Inc.", v)?.name).toBe("Home Depot");
    expect(matchVendor("Home Depot Pro", v)?.name).toBe("Home Depot");
    expect(matchVendor("Shell", v)).toBeNull();
    expect(matchVendor("A Plus Plumbing", v)).toBeNull();
    expect(matchVendor("###", v)).toBeNull();
  });
});

describe("with the books", () => {
  let base: BaseDb, db: Db, co: string;
  beforeAll(async () => {
    base = await freshDb();
    db = asUser(base, await makeUser(base));
    co = await createCompany(db, { name: "Receipts", timezone: "America/Chicago" });
  });
  it("suggests the category the vendor's last expense used", async () => {
    const acct = async (n: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, n])).rows[0].id;
    const [checking, supplies, meals] = [await acct("Checking"), await acct("Office supplies"), await acct("Meals")];
    const lowes = await saveVendor(db, co, null, { displayName: "Lowes" });
    expect(await suggestFromReceipt(db, co, raw(), today)).toMatchObject({ vendor: { id: lowes, name: "Lowes" }, categoryId: null });
    const spend = (accountId: string, txnDate: string) => createExpense(db, co, { payeeId: lowes, paymentAccountId: checking, txnDate, lines: [{ kind: "category", accountId, amountCents: 500 }] });
    await spend(supplies, "2026-12-01");
    await spend(meals, "2026-11-01");
    expect((await suggestFromReceipt(db, co, raw(), today)).categoryId).toBe(supplies);
    expect(await suggestFromReceipt(db, co, raw({ merchant: "Somewhere New" }), today)).toMatchObject({ merchant: "Somewhere New", vendor: null, categoryId: null });
    const other = asUser(base, await makeUser(base));
    expect((await suggestFromReceipt(other, co, raw(), today)).vendor).toBeNull();
  });
});

describe("the request to Claude", () => {
  let server: http.Server, client: Anthropic;
  let seen: { headers: http.IncomingHttpHeaders; body: Record<string, never> & { messages: { content: { type: string; source?: { media_type: string; data: string } }[] }[]; [k: string]: unknown } };
  let reply: { stop_reason: string; text: string };
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c)).on("end", () => {
        seen = { headers: req.headers, body: JSON.parse(b) };
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: reply.text }], stop_reason: reply.stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    client = new Anthropic({ apiKey: "test", baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, maxRetries: 0 });
  });
  afterAll(() => new Promise((r) => server.close(r)));

  it("sends only the file and the question, and gets the fields back", async () => {
    reply = { stop_reason: "end_turn", text: JSON.stringify(raw()) };
    expect(await readReceipt(Buffer.from("photo"), "image/jpeg", client)).toEqual(raw());
    expect(seen.body).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", output_config: { effort: "low", format: { type: "json_schema" } } });
    expect(seen.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(seen.body.messages).toHaveLength(1);
    expect(seen.body.messages[0].content.map((c) => c.type)).toEqual(["image", "text"]);
    expect(seen.body.messages[0].content[0].source).toEqual({ type: "base64", media_type: "image/jpeg", data: Buffer.from("photo").toString("base64") });
    await readReceipt(Buffer.from("%PDF-"), "application/pdf", client);
    expect(seen.body.messages[0].content[0].type).toBe("document");
  });

  it("says it couldn't read it when the answer was declined", async () => {
    reply = { stop_reason: "refusal", text: JSON.stringify(raw()) };
    await expect(readReceipt(Buffer.from("x"), "image/png", client)).rejects.toThrow(ReceiptUnreadable);
  });
});
