import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { saveLocation } from "@/lib/services/locations";
import { createStockItem, listStock, recordMove } from "@/lib/services/stock";
import { countSheet, finishCount, pastCounts, setCountLine, startCount, summarise } from "@/lib/services/stock-count";
import { addSeasonLists, addStarterLists, checklistsToday, listChecklists, openRun, readingSeries, runEditable, runsInPeriod, seasonLists, setCheck, getRun } from "@/lib/services/checklists";
import { drift } from "@/lib/checklists/drift";

let base: BaseDb, db: Db, me: string, co: string, walnut: string, park: string;
const at = async (id: string, loc: string) => (await listStock(db, co, { id }))[0].by_location.find((b) => b.location_id === loc)?.qty ?? 0;

beforeAll(async () => {
  base = await freshDb();
  me = await makeUser(base, "owner@example.test");
  db = asUser(base, me);
  co = await createCompany(db, { name: "Cones & Tea", timezone: "America/Chicago" });
  walnut = await saveLocation(db, co, null, { name: "Walnut" });
  park = await saveLocation(db, co, null, { name: "Park" });
});

describe("weekly stock count", () => {
  it("counts a shop against what Stock expected, sets the counts, and sums what's missing", async () => {
    const cans = await createStockItem(db, co, { name: "Red Bull cans", unit: "can", unitCost: "$2.00", startQty: 48, locationId: walnut });
    const tubs = await createStockItem(db, co, { name: "Vanilla tub", unit: "tub", startQty: 4, locationId: walnut });
    const cups = await createStockItem(db, co, { name: "Cups", unit: "sleeve", unitCost: "$5.00", startQty: 10, locationId: walnut });
    await recordMove(db, co, { itemId: cans, kind: "received", qty: 24, locationId: park });
    const id = await startCount(db, co, me, walnut);
    expect(await startCount(db, co, me, walnut)).toBe(id);
    expect(await startCount(db, co, me, park)).not.toBe(id);
    expect(await setCountLine(db, co, me, { countId: id, itemId: cans, counted: 44 })).toEqual({ expected: 48, counted: 44, diff: -4 });
    // counted again in the same count: replaces the first answer, not stacked on it
    expect(await setCountLine(db, co, me, { countId: id, itemId: cans, counted: 45 })).toEqual({ expected: 48, counted: 45, diff: -3 });
    expect(await at(cans, walnut)).toBe(45);
    expect(await at(cans, park)).toBe(24);
    await setCountLine(db, co, me, { countId: id, itemId: tubs, counted: "" });
    await setCountLine(db, co, me, { countId: id, itemId: cups, counted: 12 });
    await expect(setCountLine(db, co, me, { countId: id, itemId: cups, counted: -1 })).rejects.toThrow(/zero or more/);
    const s = summarise((await countSheet(db, co, id))!);
    expect(s).toMatchObject({ counted: 2, skipped: 1, short_cents: 600, over_cents: 1000, unpriced: 0 });
    expect(s.short).toEqual([{ name: "Red Bull cans", unit: "can", diff: -3, cents: -600 }]);
    expect(await at(tubs, walnut)).toBe(4);
    await finishCount(db, co, me, id);
    await expect(setCountLine(db, co, me, { countId: id, itemId: tubs, counted: 3 })).rejects.toThrow(/finished/);
    await expect(finishCount(db, co, me, id)).rejects.toThrow(/already/);
    const past = await pastCounts(db, co);
    expect(past.find((p) => p.id === id)).toMatchObject({ counted: 2, short: 1, short_cents: 600, location: "Walnut", finished_by: "owner@example.test" });
    const stranger = asUser(base, await makeUser(base));
    expect(await countSheet(stranger, co, id)).toBeNull();
  });
});

describe("season checklists", () => {
  it("are kept apart from the daily lists and carry on across days until finished", async () => {
    await addStarterLists(db, co);
    expect(await addSeasonLists(db, co)).toBe(2);
    await expect(addSeasonLists(db, co)).rejects.toThrow(/already/);
    const lists = await listChecklists(db, co);
    expect(lists.map((l) => [l.name, l.schedule])).toEqual([["Opening", "daily"], ["Closing", "daily"], ["End of season", "season"], ["Reopening", "season"]]);
    expect((await checklistsToday(db, co, { locationId: walnut, date: "2026-10-01" })).map((l) => l.name)).toEqual(["Opening", "Closing"]);
    const close = lists.find((l) => l.name === "End of season")!;
    const runId = await openRun(db, co, me, { checklistId: close.id, locationId: walnut, date: "2026-10-01" });
    await setCheck(db, co, me, { runId, itemId: close.items[0].id, done: true });
    // the next day: the same run
    expect(await openRun(db, co, me, { checklistId: close.id, locationId: walnut, date: "2026-10-03" })).toBe(runId);
    const run = (await getRun(db, co, runId))!.run;
    expect(runEditable(run, "2026-10-03")).toBe(true);
    const s = await seasonLists(db, co, walnut);
    expect(s.find((x) => x.name === "End of season")).toMatchObject({ run_id: runId, done: 1, run_date: "2026-10-01" });
    // a daily list from an earlier day can't be changed
    expect(runEditable({ run_date: "2026-10-01", schedule: "daily", completed_at: null }, "2026-10-03")).toBe(false);
  });
});

describe("temperatures over time", () => {
  it("joins the same reading from different lists into one series per shop, and spots warming", async () => {
    const [open, closing] = (await listChecklists(db, co)).filter((l) => l.schedule === "daily");
    const fr = (l: typeof open) => l.items.find((i) => i.text === "Dipping freezer temperature")!;
    const days = Array.from({ length: 14 }, (_, i) => `2026-11-${String(10 + i).padStart(2, "0")}`);
    for (const [n, d] of days.entries()) {
      const temp = n < 7 ? 0 : 5; // a week warmer
      const r1 = await openRun(db, co, me, { checklistId: open.id, locationId: walnut, date: d });
      await setCheck(db, co, me, { runId: r1, itemId: fr(open).id, done: true, value: temp });
      const r2 = await openRun(db, co, me, { checklistId: closing.id, locationId: walnut, date: d });
      await setCheck(db, co, me, { runId: r2, itemId: fr(closing).id, done: true, value: n === 13 ? 15 : temp });
    }
    const s = await readingSeries(db, co, { from: "2026-11-01", to: "2026-11-30", locationId: walnut });
    const freezer = s.find((x) => x.text === "Dipping freezer temperature")!;
    expect(freezer).toMatchObject({ location: "Walnut", unit: "°F", min: -10, max: 10 });
    expect(freezer.readings).toHaveLength(28);
    expect(freezer.readings.filter((r) => r.out).map((r) => [r.day, r.value, r.list])).toEqual([["2026-11-23", 15, "Closing"]]);
    expect(drift(freezer, "2026-11-23")).toBeGreaterThanOrEqual(5);
    expect(drift({ readings: freezer.readings.slice(0, 4) }, "2026-11-23")).toBeNull();
    const pack = await runsInPeriod(db, co, { from: "2026-11-01", to: "2026-11-30", locationId: walnut });
    expect(pack).toHaveLength(28);
    expect(pack[0].run.run_date).toBe("2026-11-10");
    expect(await runsInPeriod(db, co, { from: "2026-11-01", to: "2026-11-30", locationId: park })).toHaveLength(0);
  });
});
