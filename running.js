// Where a train should be right now, from the timetable alone (no live data).
//
// Stop times in the loaded timetable are minutes from midnight of the day the
// train leaves its first station, and `days` are the weekdays it leaves on.
// For every run that has started but not finished, this finds the stop the
// train is at, or the two stops it is between and how far along it is.

const { trackKm } = require("./trainInfo");

const DAY = 1440;
const IST = 330; // minutes ahead of UTC

function istNow(now) {
  const d = new Date(now + IST * 60000);
  return { date: d.toISOString().slice(0, 10), weekday: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const clock = (m) => { const day = Math.floor(m / DAY), r = m - day * DAY; return { time: String(Math.floor(r / 60)).padStart(2, "0") + ":" + String(r % 60).padStart(2, "0"), dayOffset: day }; };

function scheduledPosition(train, stations, coords, now = Date.now()) {
  const t = istNow(now), stops = train.stops;
  const first = stops[0].dep, last = stops[stops.length - 1].arr;
  const stop = (s) => ({ code: s.station, name: stations[s.station] || s.station, coords: coords[s.station] || null });
  const runs = [];
  for (let k = 0; k <= Math.ceil(last / DAY) + 1; k++) {
    const weekday = (((t.weekday - k) % 7) + 7) % 7;
    if (!train.days.includes(weekday)) continue;
    const m = t.min + k * DAY; // minutes since this run's start date
    if (m < first || m > last) continue;
    const run = { startDate: addDays(t.date, -k), minutesSinceStart: m - first };
    for (let j = 0; j < stops.length; j++) {
      const a = stops[j].arr ?? stops[j].dep, d = stops[j].dep ?? stops[j].arr;
      if (m >= a && m <= d) { Object.assign(run, { index: j, state: "at", at: { ...stop(stops[j]), arr: clock(a), dep: clock(d) }, lat: (coords[stops[j].station] || [])[0], lng: (coords[stops[j].station] || [])[1] }); break; }
      const next = stops[j + 1];
      if (next && m > d && m < (next.arr ?? next.dep)) {
        const na = next.arr ?? next.dep, f = (m - d) / (na - d);
        const c1 = coords[stops[j].station], c2 = coords[next.station];
        Object.assign(run, { index: j, state: "between", from: { ...stop(stops[j]), dep: clock(d) }, to: { ...stop(next), arr: clock(na) }, progress: Math.round(f * 100) / 100, minutesToNext: na - m });
        if (c1 && c2) { run.lat = c1[0] + (c2[0] - c1[0]) * f; run.lng = c1[1] + (c2[1] - c1[1]) * f; }
        break;
      }
    }
    if (run.state) runs.push(run);
  }
  // Next departure from the first station when no run is under way.
  let next = null;
  for (let k = 0; k <= 7 && !next; k++) {
    const weekday = (t.weekday + k) % 7;
    if (train.days.includes(weekday) && (k > 0 || first > t.min)) next = { date: addDays(t.date, k), time: clock(first).time, station: stop(stops[0]) };
  }
  // Distance from the first station along the halts (null where a halt has no coordinates).
  let km = 0;
  const route = stops.map((s, i) => {
    if (i > 0 && km != null) { const step = trackKm([stops[i - 1].station, s.station], coords); km = step == null ? null : km + step; }
    return { code: s.station, name: stations[s.station] || s.station, arr: s.arr == null ? null : clock(s.arr).time, dep: s.dep == null ? null : clock(s.dep).time, km };
  });
  for (const run of runs) {
    const a = route[run.index], b = route[run.index + 1];
    if (a.km != null) run.km = run.state === "at" || !b || b.km == null ? a.km : Math.round(a.km + (b.km - a.km) * run.progress);
  }
  return { now: { date: t.date, time: clock(t.min).time }, route, runs: runs.sort((a, b) => a.minutesSinceStart - b.minutesSinceStart), next };
}

module.exports = { scheduledPosition, istNow };
