import "server-only";
import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * Opening and closing checklists: lists of jobs for a shift, some ticked and some a reading (a
 * freezer temperature). Each day's run at a shop records who did each job and when, which is the
 * record a health inspector asks to see. A reading outside its range is flagged and can alert.
 */

export type ChecklistItem = { id: string; text: string; kind: "tick" | "number"; unit: string | null; min_value: number | null; max_value: number | null; position: number };
export type Schedule = "daily" | "season";
export type Checklist = { id: string; name: string; position: number; schedule: Schedule; items: ChecklistItem[] };

const num = (v: string | null) => (v == null ? null : Number(v));

export async function listChecklists(db: Queryable, companyId: string, opts: { all?: boolean } = {}): Promise<Checklist[]> {
  const lists = (await db.query<{ id: string; name: string; position: number; schedule: Schedule }>(
    `select id, name, position, schedule from checklists where company_id = $1 and (is_active or $2) order by schedule, position, name`, [companyId, !!opts.all])).rows;
  const items = (await db.query<Omit<ChecklistItem, "min_value" | "max_value"> & { checklist_id: string; min_value: string | null; max_value: string | null }>(
    `select id, checklist_id, text, kind, unit, min_value::text, max_value::text, position from checklist_items
      where company_id = $1 and is_active order by position, text`, [companyId])).rows;
  return lists.map((l) => ({ ...l, items: items.filter((i) => i.checklist_id === l.id).map(({ checklist_id: _c, ...i }) => ({ ...i, min_value: num(i.min_value), max_value: num(i.max_value) })) }));
}

type Starter = { name: string; items: { text: string; kind?: "number"; unit?: string; min?: number; max?: number }[] };
const SEASON: Starter[] = [
  { name: "End of season", items: [
    { text: "Sell down or move open tubs; note what's left" },
    { text: "Count all stock (Stock → Weekly count)" },
    { text: "Dipping cabinets emptied, defrosted and cleaned" },
    { text: "Storage freezer: keep running or empty, defrost and prop open" },
    { text: "Fridges emptied, cleaned and left open" },
    { text: "Blenders, scoops and dipper wells deep cleaned and stored" },
    { text: "Water lines drained if the building gets cold" },
    { text: "Perishables and opened syrups thrown out or taken" },
    { text: "Seasonal services paused (trash pickup, pest control, music)" },
    { text: "Square hardware charged and stored; online ordering paused" },
    { text: "Website and Google hours set to closed for the season" },
    { text: "Signs, tables and umbrellas brought in" },
    { text: "Doors, windows and alarm checked" },
  ] },
  { name: "Reopening", items: [
    { text: "Health permit and licenses current" },
    { text: "Water lines on; flush and check for leaks" },
    { text: "Dipping freezer running and cold", kind: "number", unit: "°F", min: -10, max: 10 },
    { text: "Storage freezer running and cold", kind: "number", unit: "°F", min: -20, max: 0 },
    { text: "Fridges running and cold", kind: "number", unit: "°F", min: 33, max: 41 },
    { text: "Everything washed and sanitized before use" },
    { text: "Opening stock order placed (Stock → Shopping list)" },
    { text: "Square hardware updated; test a sale and a refund" },
    { text: "Menu, prices and website menu updated" },
    { text: "Website and Google hours updated" },
    { text: "Staff schedule set and training done" },
    { text: "Services restarted (trash pickup, pest control, music)" },
    { text: "Signs, tables and umbrellas out" },
  ] },
];

const STARTERS: { name: string; items: { text: string; kind?: "number"; unit?: string; min?: number; max?: number }[] }[] = [
  { name: "Opening", items: [
    { text: "Dipping freezer temperature", kind: "number", unit: "°F", min: -10, max: 10 },
    { text: "Walk-in or storage freezer temperature", kind: "number", unit: "°F", min: -20, max: 0 },
    { text: "Fridge temperature", kind: "number", unit: "°F", min: 33, max: 41 },
    { text: "Hand sink stocked with soap and towels" },
    { text: "Sanitizer buckets made up" },
    { text: "Scoops and dipper wells clean, water running" },
    { text: "Cones, cups, lids and straws stocked" },
    { text: "Tea and Red Bull fridge stocked" },
    { text: "Register on and card reader working" },
  ] },
  { name: "Closing", items: [
    { text: "Dipping freezer temperature", kind: "number", unit: "°F", min: -10, max: 10 },
    { text: "Tubs covered and dipping cabinet closed" },
    { text: "Scoops, dipper wells and blenders washed" },
    { text: "Counters, toppings bar and tables wiped down" },
    { text: "Floors swept and mopped" },
    { text: "Trash and recycling taken out" },
    { text: "Low stock scanned or noted" },
    { text: "Doors locked and lights off" },
  ] },
];

async function addLists(db: Queryable, companyId: string, lists: Starter[], schedule: Schedule) {
  const start = (await db.query<{ p: number }>(`select coalesce(max(position) + 1, 0)::int as p from checklists where company_id = $1`, [companyId])).rows[0].p;
  for (const [li, l] of lists.entries()) {
    const id = (await db.query<{ id: string }>(`insert into checklists (company_id, name, position, schedule) values ($1,$2,$3,$4) returning id`, [companyId, l.name, start + li, schedule])).rows[0].id;
    for (const [ii, i] of l.items.entries())
      await db.query(`insert into checklist_items (company_id, checklist_id, text, kind, unit, min_value, max_value, position) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [companyId, id, i.text, i.kind ?? "tick", i.unit ?? null, i.min ?? null, i.max ?? null, ii]);
  }
  return lists.length;
}

/** opening and closing lists to start from, when there are no daily lists */
export async function addStarterLists(db: Queryable, companyId: string): Promise<number> {
  const have = (await db.query<{ n: number }>(`select count(*)::int as n from checklists where company_id = $1 and schedule = 'daily' and is_active`, [companyId])).rows[0].n;
  if (have) throw new UserError("You already have checklists.");
  return addLists(db, companyId, STARTERS, "daily");
}

/** end-of-season and reopening lists to start from */
export async function addSeasonLists(db: Queryable, companyId: string): Promise<number> {
  const have = (await db.query<{ n: number }>(`select count(*)::int as n from checklists where company_id = $1 and schedule = 'season' and is_active`, [companyId])).rows[0].n;
  if (have) throw new UserError("You already have season lists.");
  return addLists(db, companyId, SEASON, "season");
}

export const listInput = z.object({ id: z.string().uuid().optional(), name: z.string().trim().min(1, "Give the list a name").max(60), schedule: z.enum(["daily", "season"]).default("daily") });
export async function saveChecklist(db: Queryable, companyId: string, raw: z.input<typeof listInput>): Promise<string> {
  const v = listInput.parse(raw);
  if (v.id) {
    const r = await db.query(`update checklists set name = $3, schedule = $4 where id = $1 and company_id = $2 returning id`, [v.id, companyId, v.name, v.schedule]);
    if (!r.rows.length) throw new UserError("That list no longer exists");
    return v.id;
  }
  const pos = (await db.query<{ p: number }>(`select coalesce(max(position) + 1, 0)::int as p from checklists where company_id = $1`, [companyId])).rows[0].p;
  return (await db.query<{ id: string }>(`insert into checklists (company_id, name, position, schedule) values ($1,$2,$3,$4) returning id`, [companyId, v.name, pos, v.schedule])).rows[0].id;
}
export async function removeChecklist(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`update checklists set is_active = false where id = $1 and company_id = $2`, [id, companyId]);
}

const optNum = z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number({ message: "Enter a number" }).min(-999).max(9999).nullable());
export const itemInput = z.object({
  id: z.string().uuid().optional(),
  checklistId: z.string().uuid(),
  text: z.string().trim().min(1, "Say what to do").max(120),
  kind: z.enum(["tick", "number"]),
  unit: z.string().trim().max(10).optional(),
  min: optNum.optional(),
  max: optNum.optional(),
}).refine((v) => v.min == null || v.max == null || v.min <= v.max, { message: "The lowest has to be at or below the highest", path: ["max"] });

export async function saveChecklistItem(db: Queryable, companyId: string, raw: z.input<typeof itemInput>): Promise<string> {
  const v = itemInput.parse(raw);
  const reading = v.kind === "number";
  const vals = [v.text, v.kind, reading ? v.unit || null : null, reading ? v.min ?? null : null, reading ? v.max ?? null : null];
  if (v.id) {
    const r = await db.query(`update checklist_items set text = $3, kind = $4, unit = $5, min_value = $6, max_value = $7 where id = $1 and company_id = $2 returning id`, [v.id, companyId, ...vals]);
    if (!r.rows.length) throw new UserError("That job no longer exists");
    return v.id;
  }
  const ok = (await db.query(`select 1 from checklists where id = $1 and company_id = $2 and is_active`, [v.checklistId, companyId])).rows.length;
  if (!ok) throw new UserError("That list no longer exists");
  const pos = (await db.query<{ p: number }>(`select coalesce(max(position) + 1, 0)::int as p from checklist_items where checklist_id = $1`, [v.checklistId])).rows[0].p;
  return (await db.query<{ id: string }>(
    `insert into checklist_items (company_id, checklist_id, text, kind, unit, min_value, max_value, position) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [companyId, v.checklistId, ...vals, pos])).rows[0].id;
}
export async function removeChecklistItem(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`update checklist_items set is_active = false where id = $1 and company_id = $2`, [id, companyId]);
}
/** moves a job one place up or down its list */
export async function moveChecklistItem(db: Queryable, companyId: string, id: string, dir: "up" | "down"): Promise<void> {
  const it = (await db.query<{ checklist_id: string }>(`select checklist_id from checklist_items where id = $1 and company_id = $2`, [id, companyId])).rows[0];
  if (!it) return;
  const ids = (await db.query<{ id: string }>(`select id from checklist_items where checklist_id = $1 and is_active order by position, text`, [it.checklist_id])).rows.map((r) => r.id);
  const i = ids.indexOf(id), j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  for (const [p, x] of ids.entries()) await db.query(`update checklist_items set position = $2 where id = $1`, [x, p]);
}

// ── doing a list ──────────────────────────────────────────────────────────────────────────────

export type Check = { item_id: string; value: number | null; out_of_range: boolean; note: string | null; done_by: string | null; done_at: string };
export type Run = { id: string; checklist_id: string; name: string; schedule: Schedule; location_id: string | null; location: string | null; run_date: string; started_at: string; started_by: string | null; completed_at: string | null; completed_by: string | null };

const RUN_SQL = `select r.id, r.checklist_id, c.name, c.schedule, r.location_id, l.name as location, r.run_date::text, r.started_at::text,
       (select email from company_member_list(r.company_id) m where m.user_id = r.started_by) as started_by,
       r.completed_at::text, (select email from company_member_list(r.company_id) m where m.user_id = r.completed_by) as completed_by
  from checklist_runs r join checklists c on c.id = r.checklist_id left join locations l on l.id = r.location_id`;

/** today's run of a list at a shop, made the first time someone opens it */
export async function openRun(db: Queryable, companyId: string, userId: string, a: { checklistId: string; locationId: string | null; date: string }): Promise<string> {
  const list = (await db.query<{ schedule: Schedule }>(`select schedule from checklists where id = $1 and company_id = $2`, [a.checklistId, companyId])).rows[0];
  if (!list) throw new UserError("That list no longer exists");
  if (list.schedule === "season") {
    // carried on across days until it's finished
    const open = (await db.query<{ id: string }>(
      `select id from checklist_runs where checklist_id = $1 and location_id is not distinct from $2 and completed_at is null order by started_at desc limit 1`, [a.checklistId, a.locationId])).rows[0];
    if (open) return open.id;
  }
  if (a.locationId && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [a.locationId, companyId])).rows.length) throw new UserError("Choose a shop");
  const got = (await db.query<{ id: string }>(
    `select id from checklist_runs where checklist_id = $1 and location_id is not distinct from $2 and run_date = $3`, [a.checklistId, a.locationId, a.date])).rows[0];
  if (got) return got.id;
  return (await db.query<{ id: string }>(
    `insert into checklist_runs (company_id, checklist_id, location_id, run_date, started_by) values ($1,$2,$3,$4,$5)
     on conflict do nothing returning id`, [companyId, a.checklistId, a.locationId, a.date, userId])).rows[0]?.id
    ?? (await db.query<{ id: string }>(`select id from checklist_runs where checklist_id = $1 and location_id is not distinct from $2 and run_date = $3`, [a.checklistId, a.locationId, a.date])).rows[0].id;
}

export async function getRun(db: Queryable, companyId: string, runId: string): Promise<{ run: Run; items: ChecklistItem[]; checks: (Check & { done_by_email: string | null })[] } | null> {
  const run = (await db.query<Run>(`${RUN_SQL} where r.id = $1 and r.company_id = $2`, [runId, companyId])).rows[0];
  if (!run) return null;
  const checks = (await db.query<Omit<Check, "value"> & { value: string | null; done_by_email: string | null }>(
    `select k.item_id, k.value::text, k.out_of_range, k.note, k.done_by, k.done_at::text, m.email as done_by_email
       from checklist_checks k left join company_member_list($2) m on m.user_id = k.done_by where k.run_id = $1`, [runId, companyId])).rows
    .map((c) => ({ ...c, value: num(c.value) }));
  // the list's jobs now, plus any since removed that this run has an answer for
  const items = (await db.query<Omit<ChecklistItem, "min_value" | "max_value"> & { min_value: string | null; max_value: string | null }>(
    `select id, text, kind, unit, min_value::text, max_value::text, position from checklist_items
      where checklist_id = $1 and (is_active or id = any($2::uuid[])) order by position, text`, [run.checklist_id, checks.map((c) => c.item_id)])).rows
    .map((i) => ({ ...i, min_value: num(i.min_value), max_value: num(i.max_value) }));
  return { run, items, checks };
}

export const checkInput = z.object({
  runId: z.string().uuid(),
  itemId: z.string().uuid(),
  done: z.boolean(),
  value: optNum.optional(),
  note: z.string().trim().max(300).optional(),
});

export type CheckResult = { outOfRange: boolean; item: string; value: number | null; unit: string | null; location: string | null; checklist: string };

/** ticks a job, or records a reading. A reading is required for a reading job */
export async function setCheck(db: Queryable, companyId: string, userId: string, raw: z.input<typeof checkInput>): Promise<CheckResult | null> {
  const v = checkInput.parse(raw);
  const row = (await db.query<{ text: string; kind: string; unit: string | null; min_value: string | null; max_value: string | null; location: string | null; checklist: string; completed_at: string | null }>(
    `select i.text, i.kind, i.unit, i.min_value::text, i.max_value::text, l.name as location, c.name as checklist, r.completed_at::text
       from checklist_runs r join checklist_items i on i.checklist_id = r.checklist_id join checklists c on c.id = r.checklist_id left join locations l on l.id = r.location_id
      where r.id = $1 and i.id = $2 and r.company_id = $3`, [v.runId, v.itemId, companyId])).rows[0];
  if (!row) throw new UserError("That job no longer exists");
  if (!v.done) {
    await db.query(`delete from checklist_checks where run_id = $1 and item_id = $2`, [v.runId, v.itemId]);
    if (row.completed_at) await db.query(`update checklist_runs set completed_at = null, completed_by = null where id = $1`, [v.runId]);
    return null;
  }
  const value = row.kind === "number" ? v.value ?? null : null;
  if (row.kind === "number" && value == null) throw new UserError("Enter the reading", "value");
  const lo = num(row.min_value), hi = num(row.max_value);
  const out = value != null && ((lo != null && value < lo) || (hi != null && value > hi));
  await db.query(
    `insert into checklist_checks (run_id, item_id, company_id, value, out_of_range, note, done_by) values ($1,$2,$3,$4,$5,$6,$7)
     on conflict (run_id, item_id) do update set value = $4, out_of_range = $5, note = $6, done_by = $7, done_at = now()`,
    [v.runId, v.itemId, companyId, value, out, v.note || null, userId]);
  return { outOfRange: out, item: row.text, value, unit: row.unit, location: row.location, checklist: row.checklist };
}

/** marks the run finished; everything has to be done first, with a note on any reading that's off */
export async function finishRun(db: Queryable, companyId: string, userId: string, runId: string): Promise<void> {
  const r = await getRun(db, companyId, runId);
  if (!r) throw new UserError("That list no longer exists");
  const active = (await db.query<{ id: string }>(`select id from checklist_items where checklist_id = $1 and is_active`, [r.run.checklist_id])).rows.map((x) => x.id);
  const left = active.filter((id) => !r.checks.some((c) => c.item_id === id)).length;
  if (left) throw new UserError(`${left} ${left === 1 ? "job is" : "jobs are"} still to do`);
  const unexplained = r.checks.filter((c) => c.out_of_range && !c.note).length;
  if (unexplained) throw new UserError("Add a note to say what was done about the reading that’s off");
  await db.query(`update checklist_runs set completed_at = now(), completed_by = $2 where id = $1`, [runId, userId]);
}

export type TodayList = { id: string; name: string; total: number; done: number; flagged: number; run_id: string | null; completed_at: string | null; completed_by: string | null };

/** each list's progress today at a shop */
export async function checklistsToday(db: Queryable, companyId: string, a: { locationId: string | null; date: string }): Promise<TodayList[]> {
  return (await db.query<TodayList>(
    `select c.id, c.name,
            (select count(*)::int from checklist_items i where i.checklist_id = c.id and i.is_active) as total,
            coalesce((select count(*)::int from checklist_checks k join checklist_items i on i.id = k.item_id and i.is_active where k.run_id = r.id), 0) as done,
            coalesce((select count(*)::int from checklist_checks k where k.run_id = r.id and k.out_of_range), 0) as flagged,
            r.id as run_id, r.completed_at::text,
            (select email from company_member_list(c.company_id) m where m.user_id = r.completed_by) as completed_by
       from checklists c left join checklist_runs r on r.checklist_id = c.id and r.location_id is not distinct from $2 and r.run_date = $3
      where c.company_id = $1 and c.is_active and c.schedule = 'daily' order by c.position, c.name`, [companyId, a.locationId, a.date])).rows;
}

export type HistoryRow = Run & { total: number; done: number; flagged: number };
/** past runs, newest first, for the record */
export async function checklistHistory(db: Queryable, companyId: string, a: { from: string; to: string; locationId?: string | null }): Promise<HistoryRow[]> {
  return (await db.query<HistoryRow>(
    `select q.*, (select count(*)::int from checklist_checks k where k.run_id = q.id) as done,
            (select count(*)::int from checklist_checks k where k.run_id = q.id and k.out_of_range) as flagged,
            (select count(*)::int from checklist_items i where i.checklist_id = q.checklist_id and (i.is_active or exists (select 1 from checklist_checks k where k.run_id = q.id and k.item_id = i.id))) as total
       from (${RUN_SQL} where r.company_id = $1 and r.run_date between $2 and $3 and ($4::uuid is null or r.location_id = $4)) q
      order by q.run_date desc, q.started_at desc`, [companyId, a.from, a.to, a.locationId ?? null])).rows;
}

export type SeasonList = TodayList & { started_at: string | null; run_date: string | null };
/** the once-a-season lists, each with its latest run at the shop */
export async function seasonLists(db: Queryable, companyId: string, locationId: string | null): Promise<SeasonList[]> {
  return (await db.query<SeasonList>(
    `select c.id, c.name,
            (select count(*)::int from checklist_items i where i.checklist_id = c.id and i.is_active) as total,
            coalesce((select count(*)::int from checklist_checks k join checklist_items i on i.id = k.item_id and i.is_active where k.run_id = r.id), 0) as done,
            coalesce((select count(*)::int from checklist_checks k where k.run_id = r.id and k.out_of_range), 0) as flagged,
            r.id as run_id, r.completed_at::text, r.started_at::text, r.run_date::text,
            (select email from company_member_list(c.company_id) m where m.user_id = r.completed_by) as completed_by
       from checklists c
       left join lateral (select * from checklist_runs x where x.checklist_id = c.id and x.location_id is not distinct from $2 order by x.started_at desc limit 1) r on true
      where c.company_id = $1 and c.is_active and c.schedule = 'season' order by c.position, c.name`, [companyId, locationId])).rows;
}

/** today's run, or a season list's run that isn't finished, can be changed */
export const runEditable = (run: Pick<Run, "run_date" | "schedule" | "completed_at">, today: string) => run.run_date === today || (run.schedule === "season" && !run.completed_at);

// ── readings over time ────────────────────────────────────────────────────────────────────────

export type Reading = { day: string; at: string; value: number; out: boolean; list: string; who: string | null; note: string | null };
export type ReadingSeries = { key: string; text: string; location: string | null; unit: string | null; min: number | null; max: number | null; readings: Reading[] };

/**
 * Every reading in a period, as one series per thing measured at each shop. The same job on more
 * than one list (the dipping freezer at opening and at closing) is one series; its OK range is the
 * latest one set.
 */
export async function readingSeries(db: Queryable, companyId: string, a: { from: string; to: string; locationId?: string | null }): Promise<ReadingSeries[]> {
  const rows = (await db.query<{ text: string; location: string | null; unit: string | null; min_value: string | null; max_value: string | null; day: string; at: string; value: string; out: boolean; list: string; who: string | null; note: string | null }>(
    `select i.text, l.name as location, i.unit, i.min_value::text, i.max_value::text, r.run_date::text as day, k.done_at::text as at, k.value::text, k.out_of_range as out,
            c.name as list, m.email as who, k.note
       from checklist_checks k join checklist_items i on i.id = k.item_id join checklist_runs r on r.id = k.run_id join checklists c on c.id = r.checklist_id
       left join locations l on l.id = r.location_id left join company_member_list($1) m on m.user_id = k.done_by
      where k.company_id = $1 and i.kind = 'number' and k.value is not null and r.run_date between $2 and $3 and ($4::uuid is null or r.location_id = $4)
      order by k.done_at`, [companyId, a.from, a.to, a.locationId ?? null])).rows;
  const map = new Map<string, ReadingSeries>();
  for (const x of rows) {
    const key = `${x.location ?? ""}|${x.text.trim().toLowerCase()}`;
    const s = map.get(key) ?? { key, text: x.text, location: x.location, unit: x.unit, min: null, max: null, readings: [] };
    s.unit = x.unit; s.min = num(x.min_value); s.max = num(x.max_value);
    s.readings.push({ day: x.day, at: x.at, value: Number(x.value), out: x.out, list: x.list, who: x.who, note: x.note });
    map.set(key, s);
  }
  return [...map.values()].sort((p, q) => (p.location ?? "").localeCompare(q.location ?? "") || p.text.localeCompare(q.text));
}

export type RunDetail = NonNullable<Awaited<ReturnType<typeof getRun>>>;
/** every run in a period with its answers, oldest first: the inspection pack */
export async function runsInPeriod(db: Queryable, companyId: string, a: { from: string; to: string; locationId?: string | null }): Promise<RunDetail[]> {
  const ids = (await db.query<{ id: string }>(
    `select r.id from checklist_runs r join checklists c on c.id = r.checklist_id
      where r.company_id = $1 and r.run_date between $2 and $3 and ($4::uuid is null or r.location_id = $4)
      order by r.run_date, c.position, r.started_at`, [companyId, a.from, a.to, a.locationId ?? null])).rows;
  const out: RunDetail[] = [];
  for (const { id } of ids) { const r = await getRun(db, companyId, id); if (r) out.push(r); }
  return out;
}
