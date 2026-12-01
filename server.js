const express = require("express");
const path = require("path");
const fs = require("fs");
const { loadTimetable, planRoutes, fmtClock } = require("./planner");
const { describeTrain, trackKm } = require("./trainInfo");
const live = require("./liveData");
const { scheduledPosition } = require("./running");

// API keys for live seat availability and coach data live in .env (see README).
try { process.loadEnvFile(path.join(__dirname, ".env")); } catch { /* no .env: live features stay off */ }

const app = express();
// Uses the all-India timetable (data/india.json) when it exists; set
// RAILMITRA_DATA=sample to use the small demo timetable instead.
const indiaFile = path.join(__dirname, "data", "india.json");
const useIndia = process.env.RAILMITRA_DATA !== "sample" && fs.existsSync(indiaFile);
const dataFile = useIndia ? indiaFile : path.join(__dirname, "data", "timetable.json");
const raw = JSON.parse(fs.readFileSync(dataFile, "utf8"));
const timetable = loadTimetable(raw);
const coords = raw.coords || {};
const trainByNo = new Map(timetable.trains.map((t) => [t.no, t]));

app.disable("x-powered-by");
app.use(express.json());
// Pages, styles and scripts are always revalidated so a change shows on the next load.
app.use(express.static(path.join(__dirname, "public"), {
  extensions: ["html"],
  setHeaders: (res, file) => { if (/\.(html|css|js)$/.test(file)) res.setHeader("Cache-Control", "no-cache"); }
}));

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", data: useIndia ? "india" : "sample", stations: Object.keys(timetable.stations).length, trains: timetable.trains.length, live: live.configured() });
});

app.get("/api/stations", (req, res) => {
  const q = (req.query.q || "").toString().trim().toLowerCase();
  const stations = Object.entries(timetable.stations)
    .map(([code, name]) => ({ code, name, trains: (timetable.byStation.get(code) || []).length }))
    .filter((s) => !q || s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q));
  res.json(stations);
});

app.get("/api/trains", (_req, res) => {
  res.json(timetable.trains.map((t) => ({
    no: t.no,
    name: t.name,
    days: t.days,
    stops: t.stops.map((s) => ({ station: s.station, arr: s.arr, dep: s.dep }))
  })));
});

// GET /api/search?from=INDB&to=MHRG&date=2026-12-05&arriveBy=2026-12-06T08:00&sortBy=duration
app.get("/api/search", (req, res) => {
  try {
    const { from, to, date, arriveBy, sortBy, maxChanges, minTransfer, maxWait } = req.query;
    const options = {
      sortBy,
      maxChanges: maxChanges === undefined ? 2 : Number(maxChanges),
      minTransfer: minTransfer === undefined ? 30 : Number(minTransfer),
      maxWait: maxWait === undefined ? 720 : Number(maxWait)
    };
    const routes = planRoutes(timetable, { from, to, date, arriveBy }, options);
    // Only send the names of stations that appear in the results (the full list is ~9,000).
    const stations = {};
    const codes = [from, to, ...routes.flatMap((r) => r.legs.flatMap((l) => l.halts.map((h) => h.station)))];
    const where = {};
    for (const code of codes) {
      if (timetable.stations[code]) stations[code] = timetable.stations[code];
      if (coords[code]) where[code] = coords[code];
    }
    res.json({ from, to, date, arriveBy: arriveBy || null, stations, coords: where, count: routes.length, routes });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Best journey on each of the next few days: GET /api/flex?from=INDB&to=MHRG&date=2026-12-07&days=7
app.get("/api/flex", (req, res) => {
  try {
    const { from, to, date } = req.query;
    const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 14);
    const maxChanges = req.query.maxChanges === undefined ? 2 : Number(req.query.maxChanges);
    const start = new Date(String(date) + "T00:00:00Z");
    if (Number.isNaN(start.getTime())) throw new Error("Invalid date");
    const out = [];
    for (let i = 0; i < days; i++) {
      const day = new Date(start.getTime() + i * 864e5).toISOString().slice(0, 10);
      const routes = planRoutes(timetable, { from, to, date: day }, { sortBy: "duration", maxChanges });
      const best = routes[0];
      out.push(best
        ? { date: day, count: routes.length, durationMin: best.durationMin, durationText: best.durationText, depart: best.depart, changes: best.changes, fare: Math.min(...routes.map((r) => r.fareEstimate)) }
        : { date: day, count: 0 });
    }
    res.json({ from, to, days: out });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Find trains by number or name: GET /api/train-search?q=malwa
app.get("/api/train-search", (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  if (!q) return res.json([]);
  const hits = timetable.trains
    .filter((t) => t.no.startsWith(q) || t.name.toLowerCase().includes(q))
    .sort((a, b) => (b.no.startsWith(q) - a.no.startsWith(q)) || a.no.localeCompare(b.no))
    .slice(0, 8)
    .map((t) => ({ no: t.no, name: t.name, from: t.stops[0].station, to: t.stops[t.stops.length - 1].station }));
  res.json(hits.map((h) => ({ ...h, fromName: timetable.stations[h.from], toName: timetable.stations[h.to] })));
});

// Full timetable of one train: GET /api/train/12919
app.get("/api/train/:no", (req, res) => {
  const t = trainByNo.get(req.params.no);
  if (!t) return res.status(404).json({ error: "No train with number " + req.params.no });
  const first = t.stops[0], last = t.stops[t.stops.length - 1];
  res.json({
    // Fares are for the whole run, first to last station.
    no: t.no, name: t.name, days: t.days,
    ...describeTrain(t, first.dep, { km: trackKm(t.stops.map((s) => s.station), coords) ?? Math.round((last.arr - first.dep) * 0.75) }),
    durationMin: last.arr - first.dep,
    stops: t.stops.map((s) => ({
      station: s.station, name: timetable.stations[s.station] || s.station, coords: coords[s.station] || null,
      arr: s.arr == null ? null : fmtClock(s.arr), dep: s.dep == null ? null : fmtClock(s.dep),
      haltMin: s.arr != null && s.dep != null ? s.dep - s.arr : null
    }))
  });
});

// GET /api/availability?train=12465&from=INDB&to=JP&date=2026-12-07&class=3A&quota=GN
app.get("/api/availability", async (req, res) => {
  const q = req.query;
  try {
    res.json(await live.seatAvailability({ train: String(q.train || ""), from: String(q.from || "").toUpperCase(), to: String(q.to || "").toUpperCase(), date: String(q.date || ""), cls: String(q.class || "3A"), quota: String(q.quota || "GN") }));
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/coaches/12465
app.get("/api/coaches/:train", async (req, res) => {
  try {
    res.json(await live.coachLayout(req.params.train));
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Backup trains after a missed connection: journeys from `from` to `to` that
// leave at or after `after` (minutes from midnight of `date`, may pass 1440).
// GET /api/backup?from=ADL&to=MSB&date=2026-12-02&after=760
app.get("/api/backup", (req, res) => {
  try {
    const { from, to, date } = req.query, after = Number(req.query.after);
    if (!Number.isFinite(after) || after < 0) throw new Error("Invalid time");
    const day = Math.floor(after / 1440), found = [];
    for (const d of [day, day + 1]) {
      const dt = new Date(date + "T00:00:00Z"); dt.setUTCDate(dt.getUTCDate() + d);
      const routes = planRoutes(timetable, { from, to, date: dt.toISOString().slice(0, 10) }, { sortBy: "arrival", maxChanges: 2 });
      for (const r of routes) {
        const dep = r.departAbs + d * 1440, arr = r.arriveAbs + d * 1440;
        if (dep >= after) found.push({ ...r, departAbs: dep, arriveAbs: arr, depart: fmtClock(dep), arrive: fmtClock(arr), waitFromArrival: dep - after });
      }
    }
    const seen = new Set();
    const best = found.sort((a, b) => a.arriveAbs - b.arriveAbs || a.departAbs - b.departAbs)
      .filter((r) => { const k = r.legs.map((l) => l.trainNo).join("-") + r.departAbs; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 4);
    res.json({ from, to, date, after, routes: best.map((r) => ({ depart: r.depart, arrive: r.arrive, durationText: r.durationText, changes: r.changes, fareEstimate: r.fareEstimate, waitFromArrival: r.waitFromArrival,
      legs: r.legs.map((l) => ({ trainNo: l.trainNo, trainName: l.trainName, from: l.from, to: l.to, dep: l.dep, arr: l.arr })) })) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Where the train should be now, from the timetable: GET /api/position/12951
app.get("/api/position/:no", (req, res) => {
  const t = trainByNo.get(req.params.no);
  if (!t) return res.status(404).json({ error: "No train with number " + req.params.no });
  res.json({ no: t.no, name: t.name, ...scheduledPosition(t, timetable.stations, coords) });
});

// Where the train is now from the live times: at its last reported stop, or
// between the last stop it left and the next one, by time.
function livePosition(r) {
  const t = (x) => (x ? Date.parse(x) : NaN), now = Date.now();
  const stops = r.stops.filter((x) => coords[x.code]);
  let k = -1;
  stops.forEach((x, i) => { if (x.status === "departed" || x.status === "arrived" || t(x.actualDeparture) <= now) k = i; });
  if (k < 0) return stops[0] ? { lat: coords[stops[0].code][0], lng: coords[stops[0].code][1], at: stops[0].code } : null;
  const a = stops[k], b = stops[k + 1];
  const left = t(a.actualDeparture);
  if (!b || a.status === "arrived" || !(left <= now)) return { lat: coords[a.code][0], lng: coords[a.code][1], at: a.code };
  const reach = t(b.actualArrival) || t(b.scheduledArrival), f = Math.max(0, Math.min(1, (now - left) / (reach - left || 1)));
  const [c1, c2] = [coords[a.code], coords[b.code]];
  return { lat: c1[0] + (c2[0] - c1[0]) * f, lng: c1[1] + (c2[1] - c1[1]) * f, from: a.code, to: b.code, progress: Math.round(f * 100) / 100 };
}

// Live running status (needs RAILRADAR_KEY): GET /api/live/12951?date=2026-12-07
app.get("/api/live/:train", async (req, res) => {
  try {
    const r = await live.liveStatus(req.params.train, req.query.date);
    if (r.current) r.current.coords = coords[r.current.code] || null;
    r.position = livePosition(r);
    res.json(r);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.use((_req, res) => res.status(404).json({ error: "Not found" }));

const PORT = process.env.PORT || 3000;
if (require.main === module) app.listen(PORT, () => console.log(`RailMitra running on http://localhost:${PORT}`));
module.exports = app;
