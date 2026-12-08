import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact } from "@/lib/services/lists";
import { createInvoice, createPayment } from "@/lib/services/transactions";
import { docByToken, newViewToken, saveItem, storeViewToken } from "@/lib/services/sales";
import { emailPortal, getPortal, makePortal, portalByToken, portalInvoiceLink, portalPaymentOk, removePortal } from "@/lib/services/portal";

// Customer portal: one private link, the customer's invoices only, and invoice links that
// don't break the emailed ones.

let base: BaseDb, me: Db, co: string, pat: string, sam: string, invA: string, invB: string;
const APP = "https://app.test";
const tokenOf = (url: string) => url.split("/portal/")[1];

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Portal Books", timezone: "America/New_York" });
  const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'income' limit 1`, [co])).rows[0].id;
  const svc = await saveItem(me, co, null, { itemType: "service", name: "Work", incomeAccountId: income });
  pat = await createContact(me, co, { kind: "customer", displayName: "Pat", email: "pat@cust.test" });
  sam = await createContact(me, co, { kind: "customer", displayName: "Sam" });
  invA = await createInvoice(me, co, { customerId: pat, txnDate: "2026-10-01", dueDate: "2026-10-31", lines: [{ itemId: svc, qty: "1", rateCents: "10000" }] });
  invB = await createInvoice(me, co, { customerId: pat, txnDate: "2026-12-01", dueDate: "2027-12-31", lines: [{ itemId: svc, qty: "1", rateCents: "5000" }] });
  await createInvoice(me, co, { customerId: sam, txnDate: "2026-12-01", dueDate: "2026-12-31", lines: [{ itemId: svc, qty: "1", rateCents: "777" }] });
});

describe("customer portal", () => {
  it("shows only this customer's invoices, with what's owed and overdue", async () => {
    const url = await makePortal(me, co, pat, APP);
    expect(url).toMatch(/^https:\/\/app\.test\/portal\/[A-Za-z0-9_-]{43}$/);
    expect((await getPortal(me, co, pat, APP))!.url).toBe(url);
    const p = (await portalByToken(base, tokenOf(url), { markOpened: true }))!;
    expect(p).toMatchObject({ customer: "Pat", company: "Portal Books", owed_cents: 15000 });
    expect(p.open.map((i) => i.id)).toEqual([invA, invB]);
    expect(p.overdue_cents).toBe(p.open[0].overdue ? 10000 : 0);
    expect((await getPortal(me, co, pat, APP))!.last_opened_at).toBeTruthy();
  });

  it("opens an invoice with its own link, leaving the emailed link working", async () => {
    const url = (await getPortal(me, co, pat, APP))!.url!;
    const emailed = newViewToken();
    await storeViewToken(me, co, invA, emailed);
    const t = (await portalInvoiceLink(base, tokenOf(url), invA))!;
    expect((await docByToken(base, t))!.id).toBe(invA);
    expect((await docByToken(base, emailed))!.id).toBe(invA);
    const samsInvoice = (await me.query<{ id: string }>(`select id from transactions where contact_id = $1`, [sam])).rows[0].id;
    expect(await portalInvoiceLink(base, tokenOf(url), samsInvoice)).toBeNull();
  });

  it("shows each invoice as paid, partly paid or not paid, with a receipt for each payment", async () => {
    const url = (await getPortal(me, co, pat, APP))!.url!;
    const checking = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
    const full = await createPayment(me, co, { customerId: pat, txnDate: "2026-11-05", depositToAccountId: checking, amountCents: 10000, applications: [{ invoiceId: invA, amountCents: 10000 }] });
    const part = await createPayment(me, co, { customerId: pat, txnDate: "2026-12-02", depositToAccountId: checking, amountCents: 2000, applications: [{ invoiceId: invB, amountCents: 2000 }] });
    const p = (await portalByToken(base, tokenOf(url)))!;
    expect(p.paid.map((i) => [i.id, i.status, i.payments.map((x) => [x.id, x.amount_cents])])).toEqual([[invA, "paid", [[full, 10000]]]]);
    expect(p.open.map((i) => [i.id, i.status, i.balance_cents, i.payments.map((x) => x.id)])).toEqual([[invB, "partial", 3000, [part]]]);
    expect(await portalPaymentOk(base, p, full)).toBe(true);
    const samPay = await createPayment(me, co, { customerId: sam, txnDate: "2026-12-02", depositToAccountId: checking, amountCents: 777, applications: [] });
    expect(await portalPaymentOk(base, p, samPay)).toBe(false); // someone else's
    expect(await portalPaymentOk(base, p, invA)).toBe(false); // not a payment
  });

  it("a new link replaces the old; turning it off ends it; emailing sends the link", async () => {
    const old = (await getPortal(me, co, pat, APP))!.url!;
    const fresh = await makePortal(me, co, pat, APP);
    expect(await portalByToken(base, tokenOf(old))).toBeNull();
    expect(await portalByToken(base, tokenOf(fresh))).not.toBeNull();
    const t = captureTransport();
    await emailPortal(me, co, pat, { to: "pat@cust.test" }, { appUrl: APP, transport: t });
    expect(t.sent[0].subject).toBe("Your account with Portal Books");
    expect(t.sent[0].text).toContain(fresh);
    await removePortal(me, co, pat);
    expect(await portalByToken(base, tokenOf(fresh))).toBeNull();
    expect(await portalByToken(base, "not-a-token")).toBeNull();
  });
});
