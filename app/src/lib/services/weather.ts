import "server-only";
import { z } from "zod";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * The weather at each shop, next to its sales. US government sources, free and keyless:
 *  - NOAA's daily summaries (NCEI) for history: highs, lows and rain by day, a week or two behind
 *  - the National Weather Service for the days since (station observations) and the week ahead
 *  - the Census Bureau's geocoder to turn a typed address into a point, if the owner wants that
 * Only the point (and a typed address, when looked up) leaves the server. Nothing about the business.
 */

const UA = "Levelstone/1.0 (self-hosted bookkeeping; weather by shop)";
export type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
const real: Fetch = (url, init) => fetch(url, { ...init, headers: { "user-agent": UA, accept: "application/geo+json, application/json", ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(20_000) });
async function getJson<T>(f: Fetch, url: string): Promise<T> {
  const r = await f(url);
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  return (await r.json()) as T;
}

export type Place = { id: string; location_id: string | null; location: string | null; label: string; lat: number; lon: number; nws_station: string | null; ghcn_station: string | null; synced_at: string | null; error: string | null };

export async function weatherPlaces(db: Queryable, companyId: string): Promise<Place[]> {
  return (await db.query<Omit<Place, "lat" | "lon"> & { lat: string; lon: string }>(
    `select p.id, p.location_id, l.name as location, p.label, p.lat::text, p.lon::text, p.nws_station, p.ghcn_station, p.synced_at::text, p.error
       from weather_places p left join locations l on l.id = p.location_id where p.company_id = $1 order by l.name nulls first`, [companyId])).rows
    .map((p) => ({ ...p, lat: Number(p.lat), lon: Number(p.lon) }));
}

/** an address to a point, through the Census Bureau's geocoder (US addresses only) */
export async function lookUpAddress(address: string, f: Fetch = real): Promise<{ lat: number; lon: number; matched: string }> {
  const a = address.trim().slice(0, 200);
  if (a.length < 5) throw new UserError("Enter the shop’s street address, city and state", "address");
  const u = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=${encodeURIComponent(a)}`;
  const d = await getJson<{ result?: { addressMatches?: { matchedAddress: string; coordinates: { x: number; y: number } }[] } }>(f, u);
  const m = d.result?.addressMatches?.[0];
  if (!m) throw new UserError("That address wasn’t found. Check it, or enter the map coordinates instead.", "address");
  return { lat: Math.round(m.coordinates.y * 1e5) / 1e5, lon: Math.round(m.coordinates.x * 1e5) / 1e5, matched: m.matchedAddress };
}

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

/** the nearest NOAA daily station with temperatures reported in the last month */
export async function findHistoryStation(lat: number, lon: number, today: string, f: Fetch = real): Promise<string | null> {
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
  for (const r of [0.2, 0.45, 0.9]) {
    const bbox = [round(lat + r, 3), round(lon - r, 3), round(lat - r, 3), round(lon + r, 3)].join(",");
    const d = await getJson<{ results?: { stations: { id: string; dataTypes?: { id: string; endDate?: string }[] }[]; boundingPoints?: { coordinates: [number, number] }[] }[] }>(f,
      `https://www.ncei.noaa.gov/access/services/search/v1/data?dataset=daily-summaries&bbox=${bbox}&startDate=${since}&endDate=${today}&limit=50`);
    const ok = (d.results ?? []).filter((x) => x.stations[0]?.dataTypes?.some((t) => t.id === "TMAX" && (t.endDate ?? "") >= since))
      .map((x) => { const [plon, plat] = x.boundingPoints?.[0]?.coordinates ?? [lon, lat]; return { id: x.stations[0].id, d: (plat - lat) ** 2 + ((plon - lon) * Math.cos((lat * Math.PI) / 180)) ** 2 }; })
      // airports first (most complete), then the nearest
      .sort((a, b) => Number(!a.id.startsWith("USW")) - Number(!b.id.startsWith("USW")) || a.d - b.d);
    if (ok.length) return ok[0].id;
  }
  return null;
}

/** the Weather Service's nearest observation station and forecast for a point */
export async function findNws(lat: number, lon: number, f: Fetch = real): Promise<{ station: string | null; forecastUrl: string | null }> {
  const p = await getJson<{ properties: { observationStations?: string; forecast?: string } }>(f, `https://api.weather.gov/points/${round(lat, 4)},${round(lon, 4)}`);
  let station: string | null = null;
  // the links in its answer are followed later: only to the Weather Service itself
  const nws = (u?: string) => (u && /^https:\/\/api\.weather\.gov\//.test(u) ? u : undefined);
  p.properties.observationStations = nws(p.properties.observationStations);
  p.properties.forecast = nws(p.properties.forecast);
  if (p.properties.observationStations) {
    const s = await getJson<{ features?: { properties: { stationIdentifier: string } }[] }>(f, `${p.properties.observationStations}?limit=1`);
    station = s.features?.[0]?.properties.stationIdentifier ?? null;
  }
  return { station, forecastUrl: p.properties.forecast ?? null };
}

export const placeInput = z.object({
  locationId: z.string().uuid().nullable(),
  label: z.string().trim().max(200).default(""),
  lat: z.coerce.number({ message: "Enter the latitude" }).min(18, "Enter a point in the US").max(72, "Enter a point in the US"),
  lon: z.coerce.number({ message: "Enter the longitude" }).min(-180, "Enter a point in the US").max(-60, "Enter a point in the US"),
});

/** sets where a shop is, finds its stations, and fetches its weather */
export async function savePlace(db: Queryable, base: BaseDb, companyId: string, raw: z.input<typeof placeInput>, opts: { today: string; tz: string; fetch?: Fetch }): Promise<string> {
  const v = placeInput.parse(raw);
  if (v.locationId && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [v.locationId, companyId])).rows.length) throw new UserError("Choose a shop");
  const f = opts.fetch ?? real;
  const [nws, ghcn] = await Promise.all([
    findNws(v.lat, v.lon, f).catch(() => { throw new UserError("The Weather Service didn’t recognise that point. Weather is for places in the US."); }),
    findHistoryStation(v.lat, v.lon, opts.today, f).catch(() => null),
  ]);
  const id = (await db.query<{ id: string }>(
    `insert into weather_places (company_id, location_id, label, lat, lon, nws_station, ghcn_station, forecast_url) values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (company_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid))
     do update set label = $3, lat = $4, lon = $5, nws_station = $6, ghcn_station = $7, forecast_url = $8, synced_at = null, error = null
     returning id`, [companyId, v.locationId, v.label || `${v.lat}, ${v.lon}`, v.lat, v.lon, nws.station, ghcn, nws.forecastUrl])).rows[0].id;
  await db.query(`delete from weather_days where place_id = $1`, [id]);
  await syncPlace(base, id, { ...opts, fetch: f });
  return id;
}
export async function removePlace(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`delete from weather_places where id = $1 and company_id = $2`, [id, companyId]);
}

const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const localDay = (iso: string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const localHour = (iso: string, tz: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date(iso)));
const cToF = (c: number) => round(c * 1.8 + 32, 1);
const HISTORY_YEARS = 2;

type Day = { day: string; high: number | null; low: number | null; precip: number | null; summary: string | null; rain: number | null; source: "history" | "observed" | "forecast" };

/** NOAA daily summaries between two dates */
export async function fetchHistory(station: string, from: string, to: string, f: Fetch = real): Promise<Day[]> {
  const d = await getJson<{ DATE: string; TMAX?: string; TMIN?: string; PRCP?: string }[]>(f,
    `https://www.ncei.noaa.gov/access/services/data/v1?dataset=daily-summaries&stations=${station}&startDate=${from}&endDate=${to}&dataTypes=TMAX,TMIN,PRCP&units=standard&format=json`);
  const n = (s?: string) => (s == null || s.trim() === "" ? null : Number(s));
  return (Array.isArray(d) ? d : []).map((r) => ({ day: r.DATE.slice(0, 10), high: n(r.TMAX), low: n(r.TMIN), precip: n(r.PRCP), summary: null, rain: null, source: "history" as const }));
}

/** the last week of station observations, as days in the shop's time zone */
export async function fetchObserved(station: string, tz: string, now: Date, f: Fetch = real): Promise<Day[]> {
  const start = new Date(now.getTime() - 7 * 86400000).toISOString();
  const d = await getJson<{ features?: { properties: { timestamp: string; temperature?: { value: number | null }; precipitationLastHour?: { value: number | null }; textDescription?: string } }[] }>(f,
    `https://api.weather.gov/stations/${station}/observations?start=${encodeURIComponent(start)}&limit=500`);
  type Acc = { temps: number[]; rainByHour: Map<string, number>; words: Map<string, number> };
  const byDay = new Map<string, Acc>();
  const today = localDay(now.toISOString(), tz);
  for (const o of d.features ?? []) {
    const p = o.properties, day = localDay(p.timestamp, tz);
    if (day === today) continue; // not over yet
    const b: Acc = byDay.get(day) ?? { temps: [], rainByHour: new Map<string, number>(), words: new Map<string, number>() };
    if (p.temperature?.value != null) b.temps.push(p.temperature.value);
    // each report carries the rain since the top of the hour, and extra reports repeat it: the most in each hour
    if (p.precipitationLastHour?.value != null) {
      const hour = p.timestamp.slice(0, 13);
      b.rainByHour.set(hour, Math.max(b.rainByHour.get(hour) ?? 0, p.precipitationLastHour.value));
    }
    const h = localHour(p.timestamp, tz);
    if (p.textDescription && h >= 10 && h <= 19) b.words.set(p.textDescription, (b.words.get(p.textDescription) ?? 0) + 1);
    byDay.set(day, b);
  }
  return [...byDay].filter(([, b]) => b.temps.length >= 12).map(([day, b]) => ({
    day, high: cToF(Math.max(...b.temps)), low: cToF(Math.min(...b.temps)), precip: b.rainByHour.size ? round([...b.rainByHour.values()].reduce((x, y) => x + y, 0) / 25.4, 2) : null,
    summary: [...b.words].sort((x, y) => y[1] - x[1])[0]?.[0]?.slice(0, 80) ?? null, rain: null, source: "observed" as const,
  }));
}

/** the Weather Service forecast, a day per date: the daytime high and that night's low */
export async function fetchForecast(url: string, tz: string, f: Fetch = real): Promise<Day[]> {
  const d = await getJson<{ properties?: { periods?: { startTime: string; isDaytime: boolean; temperature: number; temperatureUnit: string; shortForecast: string; probabilityOfPrecipitation?: { value: number | null } }[] } }>(f, url);
  const days = new Map<string, Day>();
  for (const p of d.properties?.periods ?? []) {
    const day = localDay(p.startTime, tz);
    const t = p.temperatureUnit === "C" ? cToF(p.temperature) : p.temperature;
    const x = days.get(day) ?? { day, high: null, low: null, precip: null, summary: null, rain: null, source: "forecast" as const };
    if (p.isDaytime) { x.high = t; x.summary = p.shortForecast.slice(0, 80); }
    else { x.low = t; x.summary ??= p.shortForecast.slice(0, 80); }
    const pop = p.probabilityOfPrecipitation?.value;
    if (pop != null) x.rain = Math.max(x.rain ?? 0, pop);
    days.set(day, x);
  }
  return [...days.values()];
}

async function store(base: BaseDb, placeId: string, companyId: string, days: Day[], overwrite: ("history" | "observed" | "forecast")[]) {
  for (const d of days)
    await base.query(
      `insert into weather_days (place_id, company_id, day, high_f, low_f, precip_in, summary, rain_chance, source) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       on conflict (place_id, day) do update set high_f = $4, low_f = $5, precip_in = $6, summary = coalesce($7, weather_days.summary), rain_chance = $8, source = $9
        where weather_days.source = any($10::text[])`,
      [placeId, companyId, d.day, d.high, d.low, d.precip, d.summary, d.rain, d.source, overwrite]);
}

/** brings one place's weather up to date. Server only */
export async function syncPlace(base: BaseDb, placeId: string, opts: { today: string; tz: string; now?: Date; fetch?: Fetch }): Promise<void> {
  const p = (await base.query<{ company_id: string; nws_station: string | null; ghcn_station: string | null; forecast_url: string | null }>(
    `select company_id, nws_station, ghcn_station, forecast_url from weather_places where id = $1`, [placeId])).rows[0];
  if (!p) return;
  const f = opts.fetch ?? real, now = opts.now ?? new Date(), problems: string[] = [];
  if (p.ghcn_station) {
    try {
      const last = (await base.query<{ d: string | null }>(`select max(day)::text as d from weather_days where place_id = $1 and source = 'history'`, [placeId])).rows[0].d;
      const from = last ? addDays(last, -10) : `${Number(opts.today.slice(0, 4)) - HISTORY_YEARS}-01-01`;
      // NOAA answers one long span slowly; a year at a time
      for (let a = from; a <= opts.today; a = addDays(`${a.slice(0, 4)}-12-31`, 1)) {
        const b = `${a.slice(0, 4)}-12-31` < opts.today ? `${a.slice(0, 4)}-12-31` : opts.today;
        await store(base, placeId, p.company_id, await fetchHistory(p.ghcn_station, a, b, f), ["history", "observed", "forecast"]);
      }
    } catch (e) { problems.push(`history: ${(e as Error).message}`); }
  }
  if (p.nws_station) {
    try { await store(base, placeId, p.company_id, await fetchObserved(p.nws_station, opts.tz, now, f), ["observed", "forecast"]); }
    catch (e) { problems.push(`recent days: ${(e as Error).message}`); }
  }
  if (p.forecast_url?.startsWith("https://api.weather.gov/")) {
    try {
      await base.query(`delete from weather_days where place_id = $1 and source = 'forecast' and day < $2`, [placeId, opts.today]);
      await store(base, placeId, p.company_id, await fetchForecast(p.forecast_url, opts.tz, f), ["forecast"]);
    } catch (e) { problems.push(`forecast: ${(e as Error).message}`); }
  }
  await base.query(`update weather_places set synced_at = now(), error = $2 where id = $1`, [placeId, problems.length ? problems.join("; ").slice(0, 300) : null]);
}

/** every place not brought up to date in the last few hours. Server only */
export async function syncAllWeather(base: BaseDb, opts: { companyId?: string; staleMs?: number; now?: Date; fetch?: Fetch } = {}): Promise<{ synced: number; failures: number }> {
  const now = opts.now ?? new Date();
  const rows = (await base.query<{ id: string; timezone: string }>(
    `select p.id, c.timezone from weather_places p join companies c on c.id = p.company_id
      where ($1::uuid is null or p.company_id = $1) and (p.synced_at is null or p.synced_at < $2)`,
    [opts.companyId ?? null, new Date(now.getTime() - (opts.staleMs ?? 3 * 3600_000))])).rows;
  let synced = 0, failures = 0;
  for (const r of rows) {
    try { await syncPlace(base, r.id, { today: localDay(now.toISOString(), r.timezone), tz: r.timezone, now, fetch: opts.fetch }); synced++; }
    catch (e) { failures++; console.error(`weather ${r.id}: ${(e as Error).message}`); }
  }
  return { synced, failures };
}

export type WeatherDay = { day: string; high: number | null; low: number | null; precip: number | null; summary: string | null; rain_chance: number | null; source: string };
export async function weatherDays(db: Queryable, placeId: string, from: string, to: string): Promise<WeatherDay[]> {
  return (await db.query<{ day: string; high: string | null; low: string | null; precip: string | null; summary: string | null; rain_chance: number | null; source: string }>(
    `select day::text, high_f::text as high, low_f::text as low, precip_in::text as precip, summary, rain_chance, source from weather_days
      where place_id = $1 and day between $2 and $3 order by day`, [placeId, from, to])).rows
    .map((d) => ({ ...d, high: d.high == null ? null : Number(d.high), low: d.low == null ? null : Number(d.low), precip: d.precip == null ? null : Number(d.precip) }));
}

// ── sales next to the weather ─────────────────────────────────────────────────────────────────

export const BANDS = [
  { key: "cold", label: "Below 60°F", lo: -999, hi: 60 },
  { key: "cool", label: "60–69°F", lo: 60, hi: 70 },
  { key: "mild", label: "70–79°F", lo: 70, hi: 80 },
  { key: "warm", label: "80–89°F", lo: 80, hi: 90 },
  { key: "hot", label: "90°F and up", lo: 90, hi: 999 },
] as const;
const bandOf = (high: number) => BANDS.find((b) => high >= b.lo && high < b.hi)!.key;
const WET = 0.1; // inches: a rainy day
const MIN_DAYS = 5; // fewer days than this in a group says nothing
const MIN_OPEN = 30; // and no hints for the week ahead until there's this much history

export type DayRow = WeatherDay & { cents: number };
export type Band = { key: string; label: string; days: number; avg_cents: number; vs_usual: number | null };
export type SalesWeather = {
  days: DayRow[];
  bands: Band[];
  rain: { dry: Band; wet: Band };
  /** expect_cents: a usual day of that weekday, moved by what days with that weather have done; null until there's enough history */
  forecast: (WeatherDay & { hint: "busier" | "quieter" | null; band_vs_usual: number | null; expect_cents: number | null })[];
  open_days: number;
};

/**
 * Each day's sales (income in the books, at the place's shop) with its weather, and how sales on
 * hot, cold and rainy days compare with a usual day. "Usual" is the average for that day of the
 * week, so a hot Saturday isn't credited to the heat alone. Days with no sales (closed) are left out.
 */
export async function salesWithWeather(db: Queryable, companyId: string, a: { placeId: string; locationId: string | null; from: string; to: string; today: string }): Promise<SalesWeather> {
  const [weather, sales, forecast] = await Promise.all([
    weatherDays(db, a.placeId, a.from, a.to),
    db.query<{ day: string; cents: string }>(
      `select e.txn_date::text as day, sum(e.credit_cents - e.debit_cents)::text as cents
         from ledger_entries e join accounts a on a.id = e.account_id and a.account_type = 'income' join transactions t on t.id = e.transaction_id
        where e.company_id = $1 and e.txn_date between $2 and $3 and ($4::uuid is null or t.location_id = $4)
        group by 1`, [companyId, a.from, a.to, a.locationId]),
    weatherDays(db, a.placeId, a.today, addDays(a.today, 7)),
  ]);
  const cents = new Map(sales.rows.map((r) => [r.day, Number(r.cents)]));
  const days: DayRow[] = weather.filter((w) => w.source !== "forecast" && w.day < a.today).map((w) => ({ ...w, cents: cents.get(w.day) ?? 0 })).reverse();
  const open = days.filter((d) => d.cents > 0);

  // the usual for each day of the week
  const dow = (s: string) => new Date(`${s}T00:00:00Z`).getUTCDay();
  const byDow = new Map<number, number[]>();
  for (const d of open) byDow.set(dow(d.day), [...(byDow.get(dow(d.day)) ?? []), d.cents]);
  const usual = (s: string) => { const l = byDow.get(dow(s)); return l?.length ? l.reduce((x, y) => x + y, 0) / l.length : 0; };

  const summarise = (key: string, label: string, list: DayRow[]): Band => {
    const ratios = list.map((d) => (usual(d.day) ? d.cents / usual(d.day) : null)).filter((r): r is number => r != null);
    return {
      key, label, days: list.length,
      avg_cents: list.length ? Math.round(list.reduce((x, d) => x + d.cents, 0) / list.length) : 0,
      // too few days to say anything
      vs_usual: ratios.length >= MIN_DAYS ? Math.round((ratios.reduce((x, y) => x + y, 0) / ratios.length - 1) * 100) / 100 : null,
    };
  };
  const bands = BANDS.map((b) => summarise(b.key, b.label, open.filter((d) => d.high != null && bandOf(d.high) === b.key)));
  const rain = {
    dry: summarise("dry", "Dry days", open.filter((d) => d.precip != null && d.precip < 0.05)),
    wet: summarise("wet", `Rainy days (${WET}" or more)`, open.filter((d) => d.precip != null && d.precip >= WET)),
  };
  return {
    days, bands, rain, open_days: open.length,
    forecast: forecast.filter((f) => f.source === "forecast").map((f) => {
      const b = f.high == null ? null : bands.find((x) => x.key === bandOf(f.high!))?.vs_usual ?? null;
      const wet = (f.rain_chance ?? 0) >= 60 ? rain.wet.vs_usual : null;
      const v = open.length < MIN_OPEN ? null : wet != null && (b == null || wet < b) ? wet : b;
      const u = usual(f.day);
      const expect_cents = open.length >= MIN_OPEN && u > 0 ? Math.round((u * (1 + (v ?? 0))) / 100) * 100 : null;
      return { ...f, band_vs_usual: v, expect_cents, hint: v == null ? null : v >= 0.15 ? "busier" : v <= -0.15 ? "quieter" : null };
    }),
  };
}

// ── the morning heads-up on Home ──────────────────────────────────────────────────────────────

export type HeadsUp = { place_id: string; shop: string | null; day: string; when: "Today" | "Tomorrow"; high: number | null; summary: string | null; rain_chance: number | null; line: string | null; tone: "busier" | "quieter" | null; expect_cents: number | null };
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** today's and tomorrow's weather at each shop, and what days like it have meant for sales */
export async function headsUp(db: Queryable, companyId: string, today: string): Promise<HeadsUp[]> {
  const places = await weatherPlaces(db, companyId);
  const out: HeadsUp[] = [];
  for (const p of places) {
    const w = await salesWithWeather(db, companyId, { placeId: p.id, locationId: p.location_id, from: addDays(today, -365), to: today, today });
    for (const [n, when] of [[0, "Today"], [1, "Tomorrow"]] as const) {
      const day = addDays(today, n);
      const f = w.forecast.find((x) => x.day === day);
      if (!f) continue;
      const weekday = WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()];
      let line: string | null = null;
      if (f.hint && f.band_vs_usual != null) {
        const pct = Math.round(Math.abs(f.band_vs_usual) * 100);
        const wet = (f.rain_chance ?? 0) >= 60 && w.rain.wet.vs_usual === f.band_vs_usual;
        line = wet
          ? `Rainy days have run ${pct}% ${f.band_vs_usual < 0 ? "below" : "above"} a usual ${weekday}.`
          : `Days around ${Math.round(f.high!)}°F have run ${pct}% ${f.band_vs_usual < 0 ? "below" : "above"} a usual ${weekday}.`;
      }
      out.push({ place_id: p.id, shop: p.location, day, when, high: f.high, summary: f.summary, rain_chance: f.rain_chance, line, tone: f.hint, expect_cents: f.expect_cents });
    }
  }
  return out;
}
