import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany, companyToday } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { saveCustomer } from "@/lib/services/sales";
import { saveAlertPrefs } from "@/lib/services/alerts";
import { saveOrder, getOrder } from "@/lib/services/catering";
import { customerForRequest, declineRequest, formSettings, getRequest, listRequests, newFormLink, publicForm, saveFormNote, setFormEnabled, submitRequest, turnOnForm } from "@/lib/services/catering-requests";

let base: BaseDb, owner: Db, staff: Db, me: string, staffId: string, co: string, walnut: string, token: string, today: string;
const later = (days: number) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  owner = asUser(base, me);
  co = await createCompany(owner, { name: "Cones & Tea", timezone: "America/Chicago" });
  staffId = await makeUser(base, "counter@example.test");
  staff = asUser(base, staffId);
  await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'staff')`, [co, staffId]);
  walnut = await saveLocation(owner, co, null, { name: "Walnut" });
  await saveLocation(owner, co, null, { name: "Park" });
  today = companyToday({ timezone: "America/Chicago" });
});

describe("catering request form", () => {
  it("is off until turned on, then has a link, a note and the shops", async () => {
    expect(await formSettings(owner, co)).toBeNull();
    await turnOnForm(owner, co);
    token = (await formSettings(owner, co))!.token;
    await saveFormNote(owner, co, "Two weeks' notice, please");
    expect(await publicForm(base, token)).toMatchObject({ business: "Cones & Tea", note: "Two weeks' notice, please", shops: [{ name: "Park" }, { name: "Walnut" }] });
    expect(await publicForm(base, "nope-nope-nope-nope")).toBeNull();
    await expect(turnOnForm(staff, co)).rejects.toThrow();
  });

  it("takes a request, checks it, and alerts the owner", async () => {
    const mail = captureTransport();
    await saveAlertPrefs(owner, co, me, { byEmail: true, byPush: false, soldOut: true, runningLow: false, readings: true, requests: true });
    const send = (x: object, ip = "10.0.0.1") => submitRequest(base, { token, name: "Pat Lee", email: "pat@example.test", eventDate: later(20), ...x }, ip, { transport: mail, backoffMs: [0, 0] });
    await expect(send({ email: "", phone: "" })).rejects.toThrow(/email or a phone/);
    await expect(send({ eventDate: later(-1) })).rejects.toThrow(/hasn’t passed/);
    await expect(send({ guests: "lots" })).rejects.toThrow(/number of guests/);
    await expect(send({ locationId: "0b7c1a5e-1111-4222-8333-944455556666" })).rejects.toThrow(/Choose a shop/);
    // "Either shop" sends an empty choice
    await send({ name: "Either Shop", phone: "555-0101", locationId: "", startTime: "" }, "10.0.0.7");
    await send({ startTime: "15:30", guests: "40", place: "Town park pavilion", details: "Vanilla and peach, a cone bar", locationId: walnut });
    expect(mail.sent.length).toBe(2);
    expect(mail.sent[1].subject).toMatch(/Catering request: Pat Lee/);
    expect(mail.sent[1].text).toMatch(/40 guests/);
    // a bot filling in the hidden field: quietly dropped
    await send({ name: "Bot", website: "http://spam.test" });
    const rows = await listRequests(owner, co);
    expect(rows.map((r) => [r.name, r.guests, r.location, r.start_time]).sort()).toEqual([["Either Shop", null, null, null], ["Pat Lee", 40, "Walnut", "15:30"]]);
    // a flood from one network stops
    for (let i = 0; i < 5; i++) await send({ name: `Guest ${i}` }, "10.9.9.9");
    await expect(send({ name: "Guest 6" }, "10.9.9.9")).rejects.toThrow(/Too many/);
  });

  it("books a request as an order under an existing customer with that email, once", async () => {
    const pat = await saveCustomer(owner, co, null, { displayName: "Pat Lee", emails: "pat@example.test" });
    const req = (await listRequests(owner, co)).find((r) => r.name === "Pat Lee")!;
    expect(await customerForRequest(owner, co, req)).toBe(pat);
    const id = await saveOrder(staff, co, staffId, null, { customerId: pat, title: "Pat Lee, 40 guests", eventDate: req.event_date, guests: 40, lines: [], requestId: req.id });
    expect((await getRequest(owner, co, req.id))).toMatchObject({ status: "booked", order_id: id });
    expect((await getOrder(owner, co, id))!.title).toBe("Pat Lee, 40 guests");
    await expect(saveOrder(owner, co, me, null, { customerId: pat, title: "Again", eventDate: req.event_date, lines: [], requestId: req.id })).rejects.toThrow(/already booked/);
    expect((await listRequests(owner, co)).some((r) => r.id === req.id)).toBe(false);
  });

  it("declines, pauses and replaces the link", async () => {
    const r = (await listRequests(owner, co))[0];
    await declineRequest(staff, co, r.id);
    await expect(declineRequest(owner, co, r.id)).rejects.toThrow(/already handled/);
    await setFormEnabled(owner, co, false);
    expect(await publicForm(base, token)).toBeNull();
    await expect(submitRequest(base, { token, name: "Late", phone: "555-0100", eventDate: later(5) }, "10.3.3.3")).rejects.toThrow(/closed/);
    await setFormEnabled(owner, co, true);
    await newFormLink(owner, co);
    expect(await publicForm(base, token)).toBeNull();
    expect(await publicForm(base, (await formSettings(owner, co))!.token)).not.toBeNull();
  });
});
