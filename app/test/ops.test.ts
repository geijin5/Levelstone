import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation, setTransactionLocation } from "@/lib/services/locations";
import { createJournalEntry } from "@/lib/services/accounting";
import { createStockItem, recordMove } from "@/lib/services/stock";
import { alertPrefs, checkStockAlerts, notify, saveAlertPrefs, savePushSubscription, testAlert, vapidKeys, pushRegistered, type PushSend } from "@/lib/services/alerts";
import { addStarterLists, checklistHistory, checklistsToday, finishRun, getRun, listChecklists, moveChecklistItem, openRun, saveChecklistItem, setCheck } from "@/lib/services/checklists";
import { fetchForecast, fetchObserved, headsUp, salesWithWeather, savePlace, syncPlace, weatherDays, type Fetch } from "@/lib/services/weather";

let base: BaseDb, db: Db, me: string, co: string, walnut: string, park: string;

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  db = asUser(base, me);
  co = await createCompany(db, { name: "Cones & Tea", timezone: "America/Chicago" });
  walnut = await saveLocation(db, co, null, { name: "Walnut" });
  park = await saveLocation(db, co, null, { name: "Park" });
});

describe("stock alerts", () => {
  const pushes: { endpoint: string; title: string; body: string }[] = [];
  const push: PushSend = async (s, m) => { pushes.push({ endpoint: s.endpoint, title: m.title, body: m.body }); return s.endpoint.includes("gone") ? "gone" : "ok"; };
  let mail: ReturnType<typeof captureTransport>;
  beforeAll(() => { mail = captureTransport(); });

  it("keeps each person's own settings, private to them", async () => {
    expect(await alertPrefs(db, co, me)).toMatchObject({ byEmail: false, byPush: false, soldOut: true, devices: 0 });
    await saveAlertPrefs(db, co, me, { byEmail: true, byPush: true, soldOut: true, runningLow: true, readings: true });
    await savePushSubscription(db, me, { endpoint: "https://fcm.googleapis.com/fcm/send/phone", keys: { p256dh: "p".repeat(20), auth: "a".repeat(10) } });
    await savePushSubscription(db, me, { endpoint: "https://fcm.googleapis.com/fcm/send/gone", keys: { p256dh: "p".repeat(20), auth: "a".repeat(10) } });
    expect((await alertPrefs(db, co, me)).devices).toBe(2);
    // only the browsers' push services: never somewhere on the shop's own network
    for (const bad of ["https://192.168.1.76/hook", "https://fcm.googleapis.com.evil.test/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x"])
      await expect(savePushSubscription(db, me, { endpoint: bad, keys: { p256dh: "p".repeat(20), auth: "a".repeat(10) } })).rejects.toThrow(/isn’t supported/);
    const other = asUser(base, await makeUser(base));
    expect((await other.query(`select * from push_subscriptions`)).rows).toHaveLength(0);
    await expect(saveAlertPrefs(other, co, me, { byEmail: true, byPush: false, soldOut: true, runningLow: false, readings: false })).rejects.toThrow();
  });

  it("alerts once when an item runs out or gets low at a shop, and again after a restock", async () => {
    const tubs = await createStockItem(db, co, { name: "Vanilla tub", unit: "tub", reorderAt: 2, startQty: 3, locationId: walnut });
    await recordMove(db, co, { itemId: tubs, kind: "received", qty: 3, locationId: park });
    // the first look only remembers
    expect(await checkStockAlerts(base, co, { transport: mail, push })).toEqual({ out: 0, low: 0 });
    await recordMove(db, co, { itemId: tubs, kind: "used", qty: 2, locationId: walnut });
    expect(await checkStockAlerts(base, co, { transport: mail, push })).toEqual({ out: 0, low: 1 });
    expect(mail.sent.at(-1)!.subject).toBe("Cones & Tea: Vanilla tub is running low at Walnut");
    await recordMove(db, co, { itemId: tubs, kind: "used", qty: 1, locationId: walnut });
    expect(await checkStockAlerts(base, co, { transport: mail, push })).toEqual({ out: 1, low: 0 });
    expect(mail.sent.at(-1)!.text).toContain("Vanilla tub is out at Walnut");
    expect(pushes.at(-1)).toMatchObject({ title: "Vanilla tub is out at Walnut" });
    // a phone that's gone away is forgotten
    expect((await base.query(`select endpoint from push_subscriptions`)).rows.map((r) => (r as { endpoint: string }).endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/phone"]);
    // nothing new: no alert
    const before = mail.sent.length;
    expect(await checkStockAlerts(base, co, { transport: mail, push })).toEqual({ out: 0, low: 0 });
    expect(mail.sent.length).toBe(before);
    // restocked and out again: alerts again
    await recordMove(db, co, { itemId: tubs, kind: "received", qty: 5, locationId: walnut });
    await checkStockAlerts(base, co, { transport: mail, push });
    await recordMove(db, co, { itemId: tubs, kind: "count", qty: 0, locationId: walnut });
    expect((await checkStockAlerts(base, co, { transport: mail, push })).out).toBe(1);
  });

  it("only tells people what they asked for, and sends a test", async () => {
    await saveAlertPrefs(db, co, me, { byEmail: true, byPush: false, soldOut: false, runningLow: false, readings: true });
    expect(await notify(base, co, "sold_out", { title: "x", lines: ["x"], href: "/" }, { transport: mail, push })).toEqual({ emails: 0, pushes: 0 });
    expect(await notify(base, co, "readings", { title: "Reading off", lines: ["Freezer: 18°F"], href: "/" }, { transport: mail, push })).toEqual({ emails: 1, pushes: 0, texts: 0 });
    expect(mail.sent.at(-1)!.to).toBe("owner@example.test");
    expect(await testAlert(base, co, me, { transport: mail, push })).toMatchObject({ emails: 1, pushes: 0, none: false, problems: [] });
  });

  it("a test tells what the phone's service said, keeps a phone that only failed, and drops one that's gone", async () => {
    await saveAlertPrefs(db, co, me, { byEmail: false, byPush: true, soldOut: true, runningLow: false, readings: true });
    await base.query(`delete from push_subscriptions where user_id = $1`, [me]);
    await savePushSubscription(db, me, { endpoint: "https://web.push.apple.com/QOK", keys: { p256dh: "BKkeykeykeykey", auth: "auth1234" } });
    await savePushSubscription(db, me, { endpoint: "https://fcm.googleapis.com/fcm/send/BUSY", keys: { p256dh: "BKkeykeykeykey", auth: "auth1234" } });
    await savePushSubscription(db, me, { endpoint: "https://web.push.apple.com/DEAD", keys: { p256dh: "BKkeykeykeykey", auth: "auth1234" } });
    const send: PushSend = async (s) => s.endpoint.endsWith("DEAD") ? { result: "gone", detail: "410 Unregistered" } : s.endpoint.endsWith("BUSY") ? { result: "failed", detail: "403 the key doesn't match" } : "ok";
    expect(await testAlert(base, co, me, { push: send })).toEqual({ emails: 0, pushes: 1, texts: 0, none: false, phones: 3, removed: 1,
      problems: ["Google said 403 the key doesn't match", "Apple said 410 Unregistered"] });
    expect((await base.query<{ endpoint: string }>(`select endpoint from push_subscriptions where user_id = $1 order by endpoint`, [me])).rows.map((r) => r.endpoint))
      .toEqual(["https://fcm.googleapis.com/fcm/send/BUSY", "https://web.push.apple.com/QOK"]);
    expect(await pushRegistered(db, me, "https://web.push.apple.com/QOK")).toBe(true);
    expect(await pushRegistered(db, me, "https://web.push.apple.com/DEAD")).toBe(false);
  });

  it("makes the push keys once and keeps them", async () => {
    const a = await vapidKeys(base), b = await vapidKeys(base);
    expect(a.publicKey).toBe(b.publicKey);
    await expect(db.query(`select * from app_secrets`)).rejects.toThrow();
  });
});

describe("checklists", () => {
  it("starts from opening and closing lists, and the order can change", async () => {
    expect(await addStarterLists(db, co)).toBe(2);
    await expect(addStarterLists(db, co)).rejects.toThrow(/already/);
    const lists = await listChecklists(db, co);
    expect(lists.map((l) => l.name)).toEqual(["Opening", "Closing"]);
    const open = lists[0];
    expect(open.items[0]).toMatchObject({ kind: "number", unit: "°F", min_value: -10, max_value: 10 });
    await moveChecklistItem(db, co, open.items[1].id, "up");
    expect((await listChecklists(db, co))[0].items[0].id).toBe(open.items[1].id);
    await expect(saveChecklistItem(db, co, { checklistId: open.id, text: "Bad range", kind: "number", min: 5, max: 1 })).rejects.toThrow(/at or below/);
  });

  it("records who did each job, flags a reading that's off, and needs a note before finishing", async () => {
    const open = (await listChecklists(db, co))[0];
    const runId = await openRun(db, co, me, { checklistId: open.id, locationId: walnut, date: "2026-12-26" });
    expect(await openRun(db, co, me, { checklistId: open.id, locationId: walnut, date: "2026-12-26" })).toBe(runId);
    expect(await openRun(db, co, me, { checklistId: open.id, locationId: park, date: "2026-12-26" })).not.toBe(runId);
    const freezer = open.items.find((i) => i.text === "Dipping freezer temperature")!;
    await expect(setCheck(db, co, me, { runId, itemId: freezer.id, done: true })).rejects.toThrow(/reading/);
    const r = await setCheck(db, co, me, { runId, itemId: freezer.id, done: true, value: 18 });
    expect(r).toMatchObject({ outOfRange: true, location: "Walnut", item: "Dipping freezer temperature" });
    for (const i of open.items.filter((x) => x.id !== freezer.id)) await setCheck(db, co, me, { runId, itemId: i.id, done: true, value: i.kind === "number" ? (i.max_value ?? 0) : undefined });
    await expect(finishRun(db, co, me, runId)).rejects.toThrow(/note/);
    await setCheck(db, co, me, { runId, itemId: freezer.id, done: true, value: 18, note: "Moved tubs to the back freezer" });
    await finishRun(db, co, me, runId);
    const got = await getRun(db, co, runId);
    expect(got!.run.completed_by).toBe("owner@example.test");
    expect(got!.checks.find((c) => c.item_id === freezer.id)).toMatchObject({ value: 18, out_of_range: true, done_by_email: "owner@example.test" });
    const today = await checklistsToday(db, co, { locationId: walnut, date: "2026-12-26" });
    expect(today[0]).toMatchObject({ name: "Opening", done: open.items.length, total: open.items.length, flagged: 1 });
    expect(today[0].completed_at).toBeTruthy();
    // unticking reopens it
    await setCheck(db, co, me, { runId, itemId: open.items.at(-1)!.id, done: false });
    expect((await getRun(db, co, runId))!.run.completed_at).toBeNull();
    const h = await checklistHistory(db, co, { from: "2026-12-01", to: "2026-12-31", locationId: walnut });
    expect(h.map((x) => [x.name, x.location, x.flagged])).toEqual([["Opening", "Walnut", 1]]);
    const stranger = asUser(base, await makeUser(base));
    expect(await getRun(stranger, co, runId)).toBeNull();
  });
});

describe("weather", () => {
  const SATURDAYS = Array.from({ length: 32 }, (_, i) => new Date(Date.UTC(2026, 0, 3 + 7 * i)).toISOString().slice(0, 10));
  const calls: string[] = [];
  const json = (data: unknown) => ({ ok: true, status: 200, json: async () => data });
  const obs = (iso: string, c: number, rainMm: number | null = null, text = "Clear") => ({ properties: { timestamp: iso, temperature: { value: c }, precipitationLastHour: { value: rainMm }, textDescription: text } });
  const fake: Fetch = async (url) => {
    calls.push(url);
    if (url.includes("api.weather.gov/points/")) return json({ properties: { observationStations: "https://api.weather.gov/gridpoints/XXX/1,1/stations", forecast: "https://api.weather.gov/gridpoints/XXX/1,1/forecast" } });
    if (url.includes("/stations?limit=1")) return json({ features: [{ properties: { stationIdentifier: "KTST" } }] });
    if (url.includes("search/v1/data")) return json({ results: [
      { stations: [{ id: "US1MOXX0001", dataTypes: [{ id: "PRCP", endDate: "2026-12-25" }] }], boundingPoints: [{ coordinates: [-94.5, 39.1] }] },
      { stations: [{ id: "USC00000001", dataTypes: [{ id: "TMAX", endDate: "2026-12-20" }] }], boundingPoints: [{ coordinates: [-94.58, 39.1] }] },
      { stations: [{ id: "USW00000002", dataTypes: [{ id: "TMAX", endDate: "2026-12-16" }] }], boundingPoints: [{ coordinates: [-94.9, 39.3] }] },
    ] });
    if (url.includes("services/data/v1")) {
      const from = new URL(url).searchParams.get("startDate")!;
      if (!from.startsWith("2026")) return json([]);
      // 32 Saturdays: hot and dry, or mild and rainy, in turn
      return json([...SATURDAYS.map((d, i) => (i % 2 ? { DATE: d, TMAX: "78", TMIN: "60", PRCP: "0.80" } : { DATE: d, TMAX: "95", TMIN: "75", PRCP: "0.00" })),
        { DATE: "2026-12-20", TMAX: "40", TMIN: "20", PRCP: "" }]);
    }
    if (url.includes("/observations")) return json({ features: [
      ...Array.from({ length: 24 }, (_, h) => obs(`2026-12-24T${String(h).padStart(2, "0")}:53:00Z`, h < 12 ? 0 : 5, h === 15 ? 2.54 : 0, h > 15 ? "Cloudy" : "Light Rain")),
      obs("2026-12-26T15:53:00Z", 9),
    ] });
    if (url.endsWith("/forecast")) return json({ properties: { periods: [
      { startTime: "2026-12-26T12:00:00-06:00", isDaytime: true, temperature: 95, temperatureUnit: "F", shortForecast: "Sunny", probabilityOfPrecipitation: { value: 0 } },
      { startTime: "2026-12-26T18:00:00-06:00", isDaytime: false, temperature: 70, temperatureUnit: "F", shortForecast: "Clear", probabilityOfPrecipitation: { value: 10 } },
      { startTime: "2026-12-27T06:00:00-06:00", isDaytime: true, temperature: 76, temperatureUnit: "F", shortForecast: "Showers", probabilityOfPrecipitation: { value: 80 } },
    ] } });
    return { ok: false, status: 404, json: async () => ({}) };
  };

  it("turns observations and the forecast into days in the shop's time zone", async () => {
    const o = await fetchObserved("KTST", "America/Chicago", new Date("2026-12-26T18:00:00Z"), fake);
    expect(o.find((d) => d.day === "2026-12-24")).toMatchObject({ high: 41, low: 32, precip: 0.1, source: "observed" });
    const f = await fetchForecast("https://api.weather.gov/gridpoints/XXX/1,1/forecast", "America/Chicago", fake);
    expect(f).toEqual([
      { day: "2026-12-26", high: 95, low: 70, precip: null, summary: "Sunny", rain: 10, source: "forecast" },
      { day: "2026-12-27", high: 76, low: null, precip: null, summary: "Showers", rain: 80, source: "forecast" },
    ]);
  });

  it("sets up a shop, prefers an airport station, and keeps history over observations", async () => {
    const id = await savePlace(db, base, co, { locationId: walnut, label: "Walnut St", lat: 39.1, lon: -94.58 }, { today: "2026-12-26", tz: "America/Chicago", fetch: fake });
    const p = (await base.query<{ nws_station: string; ghcn_station: string; error: string | null }>(`select nws_station, ghcn_station, error from weather_places where id = $1`, [id])).rows[0];
    expect(p).toEqual({ nws_station: "KTST", ghcn_station: "USW00000002", error: null });
    // nothing about the business went out: only coordinates and station ids
    expect(calls.join(" ")).not.toMatch(/Cones|Walnut|owner/);
    const days = await weatherDays(db, id, "2026-07-01", "2026-12-31");
    expect(days.find((d) => d.day === "2026-07-04")).toMatchObject({ high: 95, source: "history" });
    expect(days.find((d) => d.day === "2026-12-26")).toMatchObject({ high: 95, source: "forecast" });
    await syncPlace(base, id, { today: "2026-12-26", tz: "America/Chicago", fetch: fake });
    expect((await weatherDays(db, id, "2026-12-20", "2026-12-20"))[0]).toMatchObject({ high: 40, precip: null, source: "history" });
    await expect(savePlace(db, base, co, { locationId: null, lat: 51.5, lon: -0.1 }, { today: "2026-12-26", tz: "America/Chicago", fetch: fake })).rejects.toThrow(/US/);
  });

  it("compares sales on hot and rainy days with a usual day for that weekday", async () => {
    const acct = async (type: string) => (await base.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = $2 order by name limit 1`, [co, type])).rows[0].id;
    const [income, bank] = [await acct("income"), await acct("bank")];
    // all Saturdays: hot ones $1,500, rainy ones $500
    for (const [i, d] of SATURDAYS.entries()) {
      const c = i % 2 ? 50_000 : 150_000;
      const id = await createJournalEntry(db, co, { txnDate: d, lines: [{ accountId: bank, debitCents: c }, { accountId: income, creditCents: c }] });
      await setTransactionLocation(db, co, id, walnut);
    }
    const place = (await base.query<{ id: string }>(`select id from weather_places where location_id = $1`, [walnut])).rows[0].id;
    const w = await salesWithWeather(db, co, { placeId: place, locationId: walnut, from: "2026-01-01", to: "2026-12-26", today: "2026-12-26" });
    expect(w.open_days).toBe(32);
    expect(w.bands.find((b) => b.key === "hot")).toMatchObject({ days: 16, avg_cents: 150_000, vs_usual: 0.5 });
    expect(w.bands.find((b) => b.key === "mild")).toMatchObject({ days: 16, avg_cents: 50_000, vs_usual: -0.5 });
    expect(w.rain.wet).toMatchObject({ days: 16, vs_usual: -0.5 });
    // too little history: no hints
    const short = await salesWithWeather(db, co, { placeId: place, locationId: walnut, from: "2026-06-01", to: "2026-12-26", today: "2026-12-26" });
    expect(short.forecast.every((f) => f.hint === null)).toBe(true);
    expect(w.forecast.map((f) => [f.day, f.hint])).toEqual([["2026-12-26", "busier"], ["2026-12-27", "quieter"]]);
    // a usual Saturday ($1,000) moved up by hot days' +50%; no Sundays on record, so no estimate
    expect(w.forecast.map((f) => f.expect_cents)).toEqual([150_000, null]);
    expect(short.forecast.every((f) => f.expect_cents === null)).toBe(true);
    // Park's sales aren't Walnut's
    const all = await salesWithWeather(db, co, { placeId: place, locationId: park, from: "2026-06-01", to: "2026-12-26", today: "2026-12-26" });
    expect(all.open_days).toBe(0);
  });

  it("gives Home a heads-up for today and tomorrow", async () => {
    const h = await headsUp(db, co, "2026-12-26");
    expect(h.map((x) => [x.when, x.high, x.tone])).toEqual([["Today", 95, "busier"], ["Tomorrow", 76, "quieter"]]);
    expect(h[0].line).toBe("Days around 95°F have run 50% above a usual Saturday.");
    expect(h[1].line).toBe("Rainy days have run 50% below a usual Sunday.");
  });
});
