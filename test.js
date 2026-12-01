const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { loadTimetable, planRoutes } = require("./planner");

const tt = loadTimetable(JSON.parse(fs.readFileSync(path.join(__dirname, "data", "timetable.json"), "utf8")));
const date = "2026-12-07";

// 1. Direct train
const direct = planRoutes(tt, { from: "INDB", to: "BPL", date });
assert(direct.some((r) => r.changes === 0 && r.legs[0].trainNo === "S1001"), "direct Indore->Bhopal missing");

// 2. Connecting route Indore -> Mahendragarh
const all = planRoutes(tt, { from: "INDB", to: "MHRG", date });
assert(all.length >= 2, "expected at least 2 connecting routes");
assert(all.every((r) => r.changes >= 1), "no direct train exists, all must have changes");

// 3. Transfer time must be >= 30 min and <= 12h
for (const r of all) for (const w of r.waits) assert(w.minutes >= 30 && w.minutes <= 720, "bad wait " + w.minutes);

// 4. Arrive-by filter (arrive before 08:00 next day)
const early = planRoutes(tt, { from: "INDB", to: "MHRG", date, arriveBy: "2026-12-08T08:00" });
assert(early.length >= 1, "expected route arriving before 08:00");
assert(early.every((r) => r.arriveAbs <= 24 * 60 + 8 * 60), "arrive-by violated");

// 5. Day-of-week: S1006 runs only Mon/Wed/Fri -> runs on Monday, not on Tuesday
const mon = planRoutes(tt, { from: "INDB", to: "JP", date });
assert(mon.some((r) => r.legs[0].trainNo === "S1006"), "S1006 should run on Monday");
const tue = planRoutes(tt, { from: "INDB", to: "JP", date: "2026-12-08" });
assert(!tue.some((r) => r.legs[0].trainNo === "S1006" && r.legs[0].dep.dayOffset === 0), "S1006 should not run on Tuesday");

// 6. Direct-only routes
const directOnly = planRoutes(tt, { from: "INDB", to: "BPL", date }, { maxChanges: 0 });
assert(directOnly.every((r) => r.changes === 0), "all routes should be direct");

// 7. Smart sorting and fare checks
const smart = planRoutes(tt, { from: "INDB", to: "MHRG", date }, { sortBy: "smart" });
assert(smart[0].recommended, "smart sort did not recommend the best route");
assert(all.every((r) => r.fareEstimate > 0), "all routes should have a fare estimate");

// 8. Errors
assert.throws(() => planRoutes(tt, { from: "INDB", to: "INDB", date }));
assert.throws(() => planRoutes(tt, { from: "XXXX", to: "BPL", date }));

// 8b. Train type, usual classes and crowd estimate
const { describeTrain } = require("./trainInfo");
assert.deepStrictEqual(describeTrain({ no: "12015", name: "Ajmer Shatabdi" }, 600).classes.map((c) => c.code), ["EC", "CC"]);
assert.strictEqual(describeTrain({ no: "12951", name: "Ndls Tejas Raj" }, 600).trainType, "Rajdhani");
assert.strictEqual(describeTrain({ no: "22163", name: "Jan Shatabdi Exp" }, 600).trainType, "Jan Shatabdi");
const memu = describeTrain({ no: "66001", name: "Ajj-Hx Memu" }, 8 * 60);
assert(memu.classes.length === 1 && memu.classes[0].code === "GN" && memu.crowd.label === "Very high", "MEMU at rush hour");
assert.strictEqual(describeTrain({ no: "66001", name: "Ajj-Hx Memu" }, 13 * 60).crowd.label, "High");
assert.strictEqual(describeTrain({ no: "12919", name: "Malwa Express" }, 600).trainType, "Mail/Express");
assert(direct[0].legs[0].classes.length && direct[0].legs[0].crowd.estimated, "legs carry classes and crowd");
// Fares per class grow with distance and class; general is the most crowded class.
const malwa = describeTrain({ no: "12919", name: "Malwa Express" }, 600, { km: 700 });
const fareOf = (code) => malwa.classes.find((c) => c.code === code).fare;
assert(fareOf("GN") < fareOf("SL") && fareOf("SL") < fareOf("3A") && fareOf("3A") < fareOf("2A"), "class fares in order");
assert(fareOf("SL") > 350 && fareOf("SL") < 500, "sleeper fare for 700 km near ₹420, got " + fareOf("SL"));
assert(describeTrain({ no: "12919", name: "Malwa Express" }, 600, { km: 900 }).classes[0].fare > malwa.classes[0].fare, "longer trip costs more");
assert.strictEqual(malwa.classes.find((c) => c.code === "GN").crowd.label, "Very high");
assert.strictEqual(malwa.classes.find((c) => c.code === "2A").crowd.label, "Low");
assert.strictEqual(describeTrain({ no: "12919", name: "Malwa Express" }, 600, { weekday: 5 }).crowd.label, "High", "Friday rush");
for (const r of all) {
  assert(r.legs.every((l) => l.km > 0 && l.classes.every((c) => c.fare > 0)), "every class has a fare");
  assert.strictEqual(r.crowdLevel, Math.max(...r.legs.map((l) => l.crowd.level)));
}
// Usual coach layout and pantry car.
const raj = describeTrain({ no: "12951", name: "Ndls Rajdhani" }, 600).coaches;
assert(raj.pantry && raj.counts["1A"] === 1 && raj.counts["3A"] > raj.counts["2A"], "Rajdhani rake");
assert.strictEqual(raj.total, raj.rake.length);
assert(!describeTrain({ no: "12001", name: "Bhopal Shatabdi" }, 600).coaches.pantry, "Shatabdi has no pantry car");
assert(describeTrain({ no: "66001", name: "Ajj-Hx Memu" }, 600).coaches.rake.every((c) => c.cls === "GN"), "MEMU is all general");
for (const r of all) for (const l of r.legs) {
  const classesInRake = new Set(l.coaches.rake.filter((c) => c.cls).map((c) => c.cls));
  assert.deepStrictEqual([...classesInRake].sort(), l.classes.map((c) => c.code).sort(), "rake matches classes for " + l.trainNo);
}
const byCrowd = planRoutes(tt, { from: "INDB", to: "MHRG", date }, { sortBy: "crowd" });
for (let i = 1; i < byCrowd.length; i++) assert(byCrowd[i - 1].crowdLevel <= byCrowd[i].crowdLevel, "crowd sort");

// 8d. Each leg lists its running days (from the boarding station) and halts
for (const r of all) for (const l of r.legs) {
  assert(Array.isArray(l.days) && l.days.length >= 1, "leg running days");
  assert(l.halts[0].station === l.from && l.halts[l.halts.length - 1].station === l.to, "halts start and end at the leg's stations");
}
const s1006 = mon.find((r) => r.legs[0].trainNo === "S1006").legs[0];
assert.deepStrictEqual(s1006.days, [1, 3, 5], "S1006 runs Mon/Wed/Fri");

// 8e. Timetable position: S1006 (sample) at a fixed moment
const { scheduledPosition } = require("./running");
{
  const tr = tt.trains[0], st = tr.stops, first = st[0].dep;
  // Pick a running day, then ask for a moment 1 minute after it leaves the first station (IST).
  const wd = tr.days[0], base = Date.UTC(2026, 11, 6 + ((wd - 0 + 7) % 7)); // 2026-12-06 is a Sunday
  const pos = scheduledPosition(tr, tt.stations, {}, base + (first + 1 - 330) * 60000);
  assert(pos.runs.length >= 1 && pos.runs[0].state, "train should be running just after it leaves");
  const before = scheduledPosition(tr, tt.stations, {}, base + (first - 330 - 60) * 60000);
  assert(before.runs.every((r) => r.startDate !== pos.runs[0].startDate), "not yet running an hour before");
  assert(before.next, "next departure known");
}

// 8c. Live data needs keys and validates input before calling out
const live = require("./liveData");
const savedKeys = [process.env.IRCTC_DEV_KEY, process.env.RAILRADAR_KEY];
delete process.env.IRCTC_DEV_KEY; delete process.env.RAILRADAR_KEY;
assert.rejects(live.seatAvailability({ train: "12465", from: "INDB", to: "JP", date: "2026-12-07" }), (e) => e.status === 503);
assert.rejects(live.coachLayout("12465"), (e) => e.status === 503);
assert.rejects(live.liveStatus("12465"), (e) => e.status === 503);
process.env.IRCTC_DEV_KEY = "x";
assert.rejects(live.seatAvailability({ train: "12465", from: "INDB", to: "JP", date: "2026-12-07", cls: "ZZ" }), (e) => e.status === 400);
assert.rejects(live.seatAvailability({ train: "abc", from: "INDB", to: "JP", date: "2026-12-07" }), (e) => e.status === 400);
if (savedKeys[0] === undefined) delete process.env.IRCTC_DEV_KEY; else process.env.IRCTC_DEV_KEY = savedKeys[0];
if (savedKeys[1] !== undefined) process.env.RAILRADAR_KEY = savedKeys[1];

// 9. All-India timetable (data/india.json, built by scripts/import-gtfs.js)
const indiaFile = path.join(__dirname, "data", "india.json");
if (fs.existsSync(indiaFile)) {
  const india = loadTimetable(JSON.parse(fs.readFileSync(indiaFile, "utf8")));
  assert(Object.keys(india.stations).length > 8000, "expected all Indian stations");
  assert(india.stations.ET && india.stations.NDLS && india.stations.HWH, "major stations missing");
  const t0 = Date.now();
  const delhiHowrah = planRoutes(india, { from: "NDLS", to: "HWH", date });
  assert(delhiHowrah.some((r) => r.changes === 0), "expected a direct New Delhi -> Howrah train");
  const indoreItarsi = planRoutes(india, { from: "INDB", to: "ET", date });
  assert(indoreItarsi.length > 0, "expected Indore -> Itarsi routes");
  // The day each leg is boarded must be one of its running days (days count from the boarding station).
  for (const day of ["2026-12-07", "2026-12-10", "2026-12-12"]) for (const r of planRoutes(india, { from: "INDB", to: "MHRG", date: day })) for (const l of r.legs) {
    const wd = new Date(Date.parse(day + "T00:00:00Z") + l.dep.dayOffset * 864e5).getUTCDay();
    assert(l.days.includes(wd), `${l.trainNo} boarded on a day it does not run`);
  }
  for (const r of [...delhiHowrah, ...indoreItarsi]) for (const w of r.waits) assert(w.minutes >= 30 && w.minutes <= 720, "bad wait " + w.minutes);
  console.log("All-India timetable OK:", Object.keys(india.stations).length, "stations,", india.trains.length, "trains, 2 searches in", Date.now() - t0, "ms");
}

console.log("All tests passed. Sample routes Indore -> Mahendragarh:");
for (const r of all) console.log(" ", r.path.join(" > "), "|", r.durationText, "| wait", r.waitText, "| fare ₹" + r.fareEstimate);
