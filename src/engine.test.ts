import assert from "node:assert/strict";
import { test } from "node:test";
import { climateOf, generateTasks, sowNow, waterInterval, weatherAlerts } from "./engine.ts";
import type { Forecast, ForecastDay } from "./engine.ts";
import { cropByKey } from "./catalog.ts";
import { emptyData } from "./seed.ts";
import type { GardenData, Plant } from "./sync/types.ts";
import { addDays } from "./dates.ts";
import { parseForecast } from "./weather.ts";

const lettuce = (planted: string, extra: Partial<Plant> = {}): Plant => ({ id: "p1", name: "Lettuce", cropKey: "lettuce", itemId: "", x: 0, y: 0, planted, status: "growing", notes: "", updated: 1, ...extra });
const tomato = (planted: string): Plant => ({ ...lettuce(planted), id: "p2", name: "Tomato", cropKey: "tomato" });
const data = (...p: Plant[]): GardenData => ({ ...emptyData(), plants: p });
const day = (date: string, x: Partial<ForecastDay> = {}): ForecastDay => ({ date, rainMm: 0, rainProb: 0, tMaxC: 22, tMinC: 12, et0Mm: 3, rhMin: 50, gustKmh: 10, ...x });
const week = (start: string, patch: Record<number, Partial<ForecastDay>> = {}): Forecast => ({
  pastRainMm: 0, days: Array.from({ length: 7 }, (_, i) => day(addDays(start, i), patch[i] ?? {})),
});

test("planned or unplanted plants make no care tasks", () => {
  assert.equal(generateTasks(data({ ...lettuce(""), status: "planned" }), null, "2026-11-10", 7).filter((t) => t.plantId).length, 0);
});

test("harvesting plants get recurring pick reminders; an open harvest window stays visible", () => {
  const pick = generateTasks(data(lettuce("2026-09-01", { status: "harvesting" })), null, "2026-11-10", 7).filter((x) => x.id.startsWith("pick:"));
  assert.ok(pick.length >= 1);
  const late = generateTasks(data(lettuce("2026-08-01")), null, "2026-11-10", 7).find((x) => x.id === "harvest:p1")!;
  assert.equal(late.overdue, true);
});

test("a plant's own interval and drip setting override the default", () => {
  assert.equal(waterInterval(lettuce("2026-11-01", { waterEveryDays: 9 }), cropByKey("lettuce"), 11), 9);
  assert.ok(waterInterval(lettuce("2026-11-01", { sun: "shade" }), cropByKey("lettuce"), 11) > waterInterval(lettuce("2026-11-01"), cropByKey("lettuce"), 11));
});

test("no per-plant watering tasks are generated, even for long-unwatered plants", () => {
  for (const pl of [lettuce("2026-11-08"), lettuce("2026-09-01"), lettuce("2026-11-01", { onDrip: true })]) {
    assert.equal(generateTasks(data(pl), null, "2026-11-10", 14).filter((x) => x.kind === "water").length, 0);
  }
});

test("climate: catalog defaults, plant overrides win", () => {
  assert.equal(climateOf(lettuce("")).heat, "tender");
  assert.equal(climateOf(tomato("")).frostTender, true);
  assert.equal(climateOf(lettuce("", { heatTolerance: "tough", heatPlan: "Move the pot" })).heat, "tough");
  assert.equal(climateOf(lettuce("", { heatPlan: "Move the pot" })).heatCare, "Move the pot");
});

test("harvest window opens at the catalog's first day", () => {
  assert.equal(generateTasks(data(lettuce("2026-11-01")), null, "2026-11-10", 60).find((x) => x.kind === "harvest")!.date, "2026-12-16");
});

test("weather alerts: heat names tender plants, frost names frost-tender, rain, wind, week", () => {
  const f = week("2026-11-10", { 1: { tMaxC: 34 }, 2: { tMinC: 1 }, 3: { rainMm: 14, rainProb: 90 }, 4: { rhMin: 12, gustKmh: 55 } });
  const a = weatherAlerts(data(lettuce("2026-11-01"), tomato("2026-11-01")), f, "2026-11-10");
  const by = (k: string) => a.find((x) => x.kind === k)!;
  assert.match(by("heat").detail, /Lettuce/);
  assert.match(by("frost").detail, /Tomato/);
  assert.match(by("rain").detail, /soak/);
  assert.match(by("rain").detail, /Forecast, not certain/);
  assert.equal(a.filter((x) => x.kind === "rain").length, 1);
  assert.match(by("wind").detail, /Santa Ana/);
  assert.ok(by("week"));
});

test("weekly drip advice: one timer answer, changes only at 10 min or more", () => {
  const d = data(lettuce("2026-11-01"));
  const wk = (et0Mm: number) => weatherAlerts(d, week("2026-11-10", {}).days.length ? { pastRainMm: 0, days: week("2026-11-10").days.map((x) => ({ ...x, et0Mm })) } : null, "2026-11-10").find((x) => x.kind === "week")!;
  // 7 x 2.5 mm = 0.69 in -> ~104 min a week -> 15 min x 6: within 10 of the current 20, so keep.
  assert.match(wk(2.5).title, /keep 20 min/);
  // 7 x 5 mm = 1.38 in -> ~207 min a week -> 35 min x 6: 15 over, so change.
  assert.match(wk(5).title, /set 35 min/);
  assert.match(wk(5).detail, /from 20 to 35 min per run/);
  const set = { ...d, meta: { ...d.meta, settings: { ...d.meta.settings, dripMinutes: 60 } } };
  assert.match(weatherAlerts(set, { pastRainMm: 0, days: week("2026-11-10").days.map((x) => ({ ...x, et0Mm: 5 })) }, "2026-11-10").find((x) => x.kind === "week")!.title, /set 35 min/);
});

test("a mild week with nothing planted has no alerts", () => {
  assert.equal(weatherAlerts(emptyData(), week("2026-11-10"), "2026-11-10").length, 0);
});

test("forecast parsing splits the two past days off", () => {
  const n = 9;
  const z = (v: number) => Array(n).fill(v);
  const f = parseForecast({
    time: Array.from({ length: n }, (_, i) => addDays("2026-11-08", i)),
    precipitation_sum: [3, 4, 0, 0, 0, 0, 0, 0, 0], precipitation_probability_max: z(0), temperature_2m_max: z(20),
    temperature_2m_min: z(10), et0_fao_evapotranspiration: z(3), relative_humidity_2m_min: z(50), wind_gusts_10m_max: z(10),
  });
  assert.equal(f.pastRainMm, 7);
  assert.equal(f.days.length, 7);
  assert.equal(f.days[0].date, "2026-11-10");
});

test("mint regrowth checks start after the pull step is ticked", () => {
  const d = emptyData();
  assert.equal(generateTasks(d, null, "2026-11-10", 60).some((t) => t.id.startsWith("mint:")), false);
  d.steps = d.steps.map((s) => (s.id === "mint-3" ? { ...s, done: true, doneAt: "2026-11-08" } : s));
  assert.equal(generateTasks(d, null, "2026-11-10", 60).find((t) => t.id === "mint:1")?.date, "2026-11-22");
});

test("monthly drip check stays a 'this month' chore until done or the month ends", () => {
  const t = generateTasks(emptyData(), null, "2026-11-05", 7).find((x) => x.id === "drip:2026-11")!;
  assert.equal(t.monthly, true);
  assert.ok(generateTasks(emptyData(), null, "2026-11-28", 1).some((x) => x.id === "drip:2026-11"));
  assert.ok(!generateTasks(emptyData(), null, "2026-12-02", 1).some((x) => x.id === "drip:2026-11"));
});

test("garden rules: tend reminder before the idle limit, weed check, winter tree pruning", () => {
  const d = data(lettuce("2026-10-01"));
  const t = generateTasks(d, null, "2026-10-25", 7);
  assert.equal(t.find((x) => x.id.startsWith("tend:"))?.date, "2026-10-24");
  assert.ok(t.some((x) => x.id === "weeds:2026-10"));
  const jan = generateTasks(emptyData(), null, "2027-01-10", 7);
  assert.ok(jan.some((x) => x.id === "prune:seed-lemon:2027" && /10 ft/.test(x.title)));
  const off = { ...emptyData(), meta: { ...emptyData().meta, settings: { ...emptyData().meta.settings, maxHeightFt: 0, weedPct: 0 } } };
  assert.ok(!generateTasks(off, null, "2027-01-10", 7).some((x) => x.id.startsWith("prune:") || x.id.startsWith("weeds:")));
});

test("a planting dated ahead does not hide the tend reminder", () => {
  const d = data(lettuce("2026-12-01"), tomato("2027-03-15"));
  const t = generateTasks(d, null, "2027-01-02", 7).find((x) => x.id.startsWith("tend:"));
  assert.deepEqual([t?.date, t?.overdue], ["2026-12-24", true]);
});

test("sow now lists optimal crops not already planted", () => {
  const names = sowNow(data(lettuce("2026-11-01")), 11).map((c) => c.key);
  assert.ok(names.includes("kale") && !names.includes("lettuce") && !names.includes("tomato"));
});
