import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice, createPayment } from "@/lib/services/transactions";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { customerStatement, sendStatement, statementCustomers, statementPdfData } from "@/lib/services/statements";

// Customer statements: open invoices with their age, unused credit, the amount due; PDF and email.

let base: BaseDb, me: Db, co: string, item: string, bank: string, pat: string, other: string;
const t = captureTransport();

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Statement Books", timezone: "America/New_York" });
  const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  bank = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
  item = await createItem(me, co, { name: "Work", type: "service", incomeAccountId: income });
  pat = await createContact(me, co, { kind: "customer", displayName: "Pat", email: "pat@example.test" });
  other = await createContact(me, co, { kind: "customer", displayName: "Other" });
  const inv = (date: string, due: string, cents: string) => createInvoice(me, co, { customerId: pat, txnDate: date, dueDate: due, lines: [{ itemId: item, qty: "1", rateCents: cents }] });
  const old = await inv("2026-08-01", "2026-08-31", "30000"); // 97 days late on Dec 6
  await inv("2026-11-01", "2026-11-20", "10000");           // 16 days late
  await inv("2026-12-01", "2026-12-31", "5000");            // not due yet
  await createPayment(me, co, { customerId: pat, txnDate: "2026-12-01", depositToAccountId: bank, amountCents: 12500, applications: [{ invoiceId: old, amountCents: 10000 }] });
});

describe("customer statements", () => {
  it("open invoices with their age, less unused credit", async () => {
    const s = (await customerStatement(me, co, pat, "2026-12-06"))!;
    expect(s.items.map((i) => [i.kind, i.open_cents, i.days_late])).toEqual([
      ["invoice", 20000, 97], ["invoice", 10000, 16], ["invoice", 5000, 0], ["credit", -2500, 0],
    ]);
    expect(s).toMatchObject({ owedCents: 35000, creditCents: 2500, overdueCents: 30000, dueCents: 32500, aging: { current: 5000, d1_30: 10000, d31_60: 0, d61_90: 0, over90: 20000 } });
    expect(await customerStatement(me, co, other, "2026-12-06")).toMatchObject({ items: [], dueCents: 0 });
    expect((await statementCustomers(me, co)).map((c) => [c.display_name, c.open_cents])).toEqual([["Other", 0], ["Pat", 32500]]);
  });

  it("the PDF in the invoice layout, with the aging and the amount due", async () => {
    const d = await statementPdfData(me, co, (await customerStatement(me, co, pat, "2026-12-06"))!);
    expect(d).toMatchObject({ kind: "Statement", partyLabel: "Statement for", facts: [["Amount due", "$325.00"]] });
    expect(d.lines[0].description).toMatch(/^Invoice \d+, 08\/01\/2026 \(97 days overdue\)$/);
    expect(d.totals).toEqual([
      { label: "Not yet due", value: "$50.00" }, { label: "1 to 30 days overdue", value: "$100.00" }, { label: "Over 90 days overdue", value: "$200.00" },
      { label: "Less unused credit", value: "-$25.00" }, { label: "Amount due", value: "$325.00", strong: true },
    ]);
    expect(Buffer.from(await renderDocPdf(d)).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("emails it from the business with the PDF", async () => {
    const r = await sendStatement(me, co, pat, { to: "pat@example.test", message: "Happy holidays" }, { today: "2026-12-06", transport: t });
    expect(r.to).toEqual(["pat@example.test"]);
    const m = t.sent.at(-1)!;
    expect(m.subject).toBe("Statement from Statement Books");
    expect(m.text).toContain("$325.00 is due, $300.00 of it overdue.");
    expect(m.attachments?.[0]).toMatchObject({ name: "Statement-Pat-2026-12-06.pdf", contentType: "application/pdf" });
    await expect(sendStatement(me, co, pat, { to: "" }, { today: "2026-12-06", transport: t })).rejects.toThrow(/at least one email/);
  });
});
