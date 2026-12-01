// RailMitra route planner: direct + connecting trains, transfer validation,
// arrive-by filtering and route comparison.
//
// Built to handle the full Indian Railways timetable (~9,000 stations, ~5,000
// trains): trains are indexed by station, and connections are only explored
// towards stations from which the destination can actually be reached.

const { describeTrain, trackKm } = require("./trainInfo");

const DAY = 1440;

function hhmm(str) { const [h, m] = str.split(":").map(Number); return h * 60 + m; }

// Stops may be objects {s, arr, dep} (sample timetable) or compact arrays
// [station, arr, dep] (generated India timetable).
function loadTimetable(raw) {
  const trains = raw.trains.map((t) => {
    let prev = -1;
    const stops = t.stops.map((st) => {
      const src = Array.isArray(st) ? { s: st[0], arr: st[1], dep: st[2] } : st;
      const out = { station: src.s, arr: null, dep: null };
      for (const key of ["arr", "dep"]) {
        if (src[key] == null) continue;
        let v = hhmm(src[key]);
        while (v < prev) v += DAY;
        out[key] = v;
        prev = v;
      }
      return out;
    });
    return { no: t.no, name: t.name, days: t.days, stops };
  });
  return { stations: raw.stations, coords: raw.coords || {}, trains, byStation: indexStations(trains) };
}

// station -> [[trainIndex, stopIndex], ...]; also gives every stop a numeric
// station id (stop.sid) so hot loops can use typed-array lookups.
function indexStations(trains) {
  const byStation = new Map();
  const ids = new Map();
  trains.forEach((train, ti) => train.stops.forEach((stop, si) => {
    if (!ids.has(stop.station)) ids.set(stop.station, ids.size);
    stop.sid = ids.get(stop.station);
    if (!byStation.has(stop.station)) byStation.set(stop.station, []);
    byStation.get(stop.station).push([ti, si]);
  }));
  byStation.ids = ids;
  return byStation;
}

function weekdayOf(dateStr, offsetDays) {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.getUTCDay();
}

function earliestBoarding(train, i, weekday, minTime, maxTime) {
  const dep = train.stops[i].dep;
  const startK = Math.floor((minTime - dep) / DAY);
  for (let k = startK; k <= startK + 3; k++) {
    const abs = k * DAY + dep;
    if (abs < minTime) continue;
    if (abs > maxTime) return null;
    if (train.days.includes(weekday(k))) return { k, abs };
  }
  return null;
}

function fmtClock(abs) {
  const day = Math.floor(abs / DAY);
  const m = abs - day * DAY;
  return { time: `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, dayOffset: day };
}
function fmtDuration(mins) { const h = Math.floor(mins / 60); const m = mins % 60; return `${h}h ${String(m).padStart(2, "0")}m`; }

// Weekdays (0=Sun..6=Sat) on which the train leaves the boarding station. A
// train's running days count from its first station, which can be a day or
// more earlier for long-distance trains.
function boardingDays(l) {
  const st = l.train.stops.find((x) => x.station === l.fromStation && x.dep != null);
  const offset = Math.floor(st.dep / DAY);
  return l.train.days.map((d) => (d + offset) % 7).sort((a, b) => a - b);
}

// Every halt of a leg, boarding and alighting stations included, with clock times.
function legHalts(l) {
  const stops = l.train.stops;
  const i = stops.findIndex((st) => st.station === l.fromStation && st.dep != null);
  let j = i + 1;
  while (j < stops.length && stops[j].station !== l.toStation) j++;
  const shift = l.dep - stops[i].dep; // train's start day relative to the search date
  return stops.slice(i, j + 1).map((st, n, all) => ({
    station: st.station,
    arr: n === 0 || st.arr == null ? null : fmtClock(shift + st.arr),
    dep: n === all.length - 1 || st.dep == null ? null : fmtClock(shift + st.dep)
  }));
}

// Distance of a leg along its halts; without coordinates, guessed from the
// running time at an average 45 km/h.
function legKm(l, halts, coords) {
  return trackKm(halts.map((h) => h.station), coords) ?? Math.round((l.arr - l.dep) * 0.75);
}

// What a typical traveller pays for a leg: the cheapest reserved class, or
// the general fare on unreserved-only trains.
function legFare(classes) {
  const reserved = classes.filter((c) => c.code !== "GN");
  return Math.min(...(reserved.length ? reserved : classes).map((c) => c.fare));
}

function planRoutes(tt, query, opts = {}) {
  const { maxChanges = 2, minTransfer = 30, maxWait = 720, sortBy = "duration" } = opts;
  const { from, to, date } = query;
  if (!tt.stations[from] || !tt.stations[to]) throw new Error("Unknown station");
  if (from === to) throw new Error("Source and destination are the same");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new Error("Invalid date");
  if (!Number.isFinite(Date.parse(date + "T00:00:00Z"))) throw new Error("Invalid date");

  let arriveByAbs = Infinity;
  if (query.arriveBy) {
    const diff = (new Date(query.arriveBy + ":00Z") - new Date(date + "T00:00:00Z")) / 60000;
    if (!Number.isFinite(diff)) throw new Error("Invalid arrive-by time");
    arriveByAbs = diff;
  }

  if (!tt.byStation) tt.byStation = indexStations(tt.trains);
  const byStation = tt.byStation;
  const weekdays = new Map();
  const weekday = (k) => { if (!weekdays.has(k)) weekdays.set(k, weekdayOf(date, k)); return weekdays.get(k); };
  const window = (ready) => (ready == null ? [0, DAY - 1] : [ready, ready + maxWait]);

  // Stations from which a single train reaches `to`: station -> [[trainIndex, boardStop, alightStop]]
  const reachTo = new Map();
  for (const [ti, j] of byStation.get(to) || []) {
    const train = tt.trains[ti];
    if (train.stops[j].arr == null) continue;
    for (let i = 0; i < j; i++) {
      const st = train.stops[i];
      if (st.dep == null || st.station === to) continue;
      if (!reachTo.has(st.station)) reachTo.set(st.station, []);
      reachTo.get(st.station).push([ti, i, j]);
    }
  }

  const reachFlag = new Uint8Array(byStation.ids.size);
  // Shortest possible ride from each such station into `to` (a lower bound for pruning).
  const minRide = new Float64Array(byStation.ids.size).fill(Infinity);
  for (const [st, list] of reachTo) {
    const sid = byStation.ids.get(st);
    reachFlag[sid] = 1;
    for (const [ti, i, j] of list) minRide[sid] = Math.min(minRide[sid], tt.trains[ti].stops[j].arr - tt.trains[ti].stops[i].dep);
  }
  // Per train: indices of stops that are such stations (the only useful places
  // to get off before the last change).
  const NONE = [];
  const reachIdx = tt.trains.map((train) => {
    let out = NONE;
    train.stops.forEach((st, j) => { if (st.arr != null && reachFlag[st.sid]) (out === NONE ? (out = []) : out).push(j); });
    return out;
  });

  // Candidates keyed by train sequence; keep the best transfer points for each.
  const best = new Map();
  function addCandidate(legs) {
    const key = legs.map((l) => l.train.no).join(">");
    const dep = legs[0].dep, arr = legs[legs.length - 1].arr;
    const cur = best.get(key);
    if (!cur || arr < cur.arr || (arr === cur.arr && dep > cur.dep)) best.set(key, { legs, dep, arr, changes: legs.length - 1 });
  }

  // Final leg from `station` into `to`.
  function finish(station, ready, legs) {
    const [minT, maxT] = window(ready);
    for (const [ti, i, j] of reachTo.get(station) || []) {
      const train = tt.trains[ti];
      if (legs.some((l) => l.train === train)) continue;
      const board = earliestBoarding(train, i, weekday, minT, maxT);
      if (!board) continue;
      addCandidate([...legs, { train, fromStation: station, toStation: to, dep: board.abs, arr: board.k * DAY + train.stops[j].arr }]);
    }
  }

  // Pareto set per transfer station: keep only partial journeys that no other
  // partial journey beats (departs no earlier from `from` AND arrives no later).
  // Anything dominated here would only produce dominated full routes.
  // makeLegs is only called when the item survives, to avoid allocating in hot loops.
  function paretoAdd(map, station, dep, arr, makeLegs) {
    let list = map.get(station);
    if (!list) map.set(station, (list = []));
    for (const e of list) if (e.dep >= dep && e.arr <= arr) return;
    for (let i = list.length - 1; i >= 0; i--) if (dep >= list[i].dep && arr <= list[i].arr) list.splice(i, 1);
    list.push({ dep, arr, legs: makeLegs() });
  }

  // All single-train legs from `station` within the boarding window; calls
  // visit(train, boardAbs, alightStopIndex, dayOffset) for every later stop.
  function eachLeg(station, ready, usedTrains, visit) {
    const [minT, maxT] = window(ready);
    for (const [ti, i] of byStation.get(station) || []) {
      const train = tt.trains[ti];
      if (train.stops[i].dep == null || i === train.stops.length - 1 || usedTrains.includes(train)) continue;
      const board = earliestBoarding(train, i, weekday, minT, maxT);
      if (!board) continue;
      for (let j = i + 1; j < train.stops.length; j++) if (train.stops[j].arr != null) visit(train, board.abs, j, board.k);
    }
  }
  const legOf = (train, fromStation, dep, j, k) =>
    ({ train, fromStation, toStation: train.stops[j].station, dep, arr: k * DAY + train.stops[j].arr });

  // Pruning bound: earliest arrival at `to` among routes already found that
  // depart at or after `dep`. A partial journey that can't arrive before that
  // would only produce a dominated route (it also has more changes).
  let bound = { deps: [], minArr: [] };
  function rebuildBound() {
    const list = [...best.values()].sort((a, b) => b.dep - a.dep);
    const deps = [], minArr = [];
    let m = Infinity;
    for (const c of list) { m = Math.min(m, c.arr); deps.push(c.dep); minArr.push(m); }
    bound = { deps, minArr };
  }
  function bestAfter(dep) { // deps are sorted descending
    let lo = 0, hi = bound.deps.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (bound.deps[mid] >= dep) lo = mid + 1; else hi = mid; }
    return lo === 0 ? Infinity : bound.minArr[lo - 1];
  }
  const hopeless = (dep, arr) => arr + minTransfer + 1 > bestAfter(dep);

  finish(from, null, []);
  if (maxChanges >= 1) {
    rebuildBound();
    // Level 1: first train from `from` to every station X.
    const level1 = new Map();
    eachLeg(from, null, [], (train, dep, j, k) => {
      const x = train.stops[j].station;
      if (x === to || x === from) return;
      const arr = k * DAY + train.stops[j].arr;
      if (hopeless(dep, arr)) return;
      paretoAdd(level1, x, dep, arr, () => [legOf(train, from, dep, j, k)]);
    });
    for (const [x, list] of level1) for (const p of list) finish(x, p.arr + minTransfer, p.legs);
    rebuildBound();
    const level2 = new Map();
    for (const [x, list] of level1) {
      if (maxChanges < 2) break;
      // Trains at X that still pass a useful station after X: [train, stopIndex, firstUsefulPos]
      const options = [];
      for (const [ti, i] of byStation.get(x) || []) {
        const train = tt.trains[ti], idx = reachIdx[ti];
        if (train.stops[i].dep == null || !idx.length || idx[idx.length - 1] <= i) continue;
        let pos = 0;
        while (idx[pos] <= i) pos++;
        options.push([train, i, idx, pos]);
      }
      if (!options.length) continue;
      for (const p of list) {
        if (hopeless(p.dep, p.arr + minTransfer + 1)) continue;
        const limit = bestAfter(p.dep) - minTransfer - 1;
        // Level 2: second train from X to a station Y that has a train into `to`.
        const used = p.legs[0].train;
        const [minT, maxT] = window(p.arr + minTransfer);
        for (const [train, i, idx, pos] of options) {
          if (train === used) continue;
          const board = earliestBoarding(train, i, weekday, minT, maxT);
          if (!board) continue;
          const base = board.k * DAY, stops = train.stops;
          for (let q = pos; q < idx.length; q++) {
            const j = idx[q], st = stops[j];
            const arr = base + st.arr;
            if (arr >= limit) break; // arrivals only get later along the train
            if (arr + minRide[st.sid] >= limit || st.station === from || st.station === x) continue;
            paretoAdd(level2, st.station, p.dep, arr, () => [p.legs[0], legOf(train, x, board.abs, j, board.k)]);
          }
        }
      }
    }
    for (const [y, list] of level2) for (const p of list) finish(y, p.arr + minTransfer, p.legs);
  }

  // Keep only routes that no other route beats on changes, arrival and departure.
  const cands = [...best.values()].filter((c) => c.arr <= arriveByAbs);
  cands.sort((a, b) => b.dep - a.dep || a.arr - b.arr || a.changes - b.changes);
  const minArr = Array(maxChanges + 2).fill(Infinity);
  const kept = [];
  for (let g = 0; g < cands.length;) {
    const c = cands[g];
    let h = g;
    while (h < cands.length && cands[h].dep === c.dep && cands[h].arr === c.arr && cands[h].changes === c.changes) h++;
    let dominated = false;
    for (let n = 0; n <= c.changes; n++) if (minArr[n] <= c.arr) dominated = true;
    if (!dominated) kept.push(...cands.slice(g, h));
    minArr[c.changes] = Math.min(minArr[c.changes], c.arr);
    g = h;
  }

  let routes = kept.map(({ legs }) => {
    const waits = []; let totalWait = 0;
    for (let i = 1; i < legs.length; i++) {
      const minutes = legs[i].dep - legs[i - 1].arr;
      totalWait += minutes;
      waits.push({ station: legs[i].fromStation, minutes });
    }
    const first = legs[0], last = legs[legs.length - 1];
    const outLegs = legs.map((l) => {
      const halts = legHalts(l);
      const info = describeTrain(l.train, l.dep, { km: legKm(l, halts, tt.coords), weekday: weekday(Math.floor(l.dep / DAY)) });
      return { trainNo: l.train.no, trainName: l.train.name, from: l.fromStation, to: l.toStation,
        dep: fmtClock(l.dep), arr: fmtClock(l.arr), durationMin: l.arr - l.dep, days: boardingDays(l), halts, ...info };
    });
    const fare = outLegs.reduce((sum, l) => sum + legFare(l.classes), 0);
    return {
      path: [first.fromStation, ...legs.map((l) => l.toStation)], changes: legs.length - 1,
      departAbs: first.dep, arriveAbs: last.arr, durationMin: last.arr - first.dep, waitMin: totalWait,
      fareEstimate: fare, km: outLegs.reduce((sum, l) => sum + l.km, 0),
      crowdLevel: Math.max(...outLegs.map((l) => l.crowd.level)),
      score: (last.arr - first.dep) + totalWait * 0.25 + (legs.length - 1) * 45,
      legs: outLegs, waits
    };
  });

  const sorters = {
    duration: (a, b) => a.durationMin - b.durationMin || a.changes - b.changes,
    changes: (a, b) => a.changes - b.changes || a.durationMin - b.durationMin,
    arrival: (a, b) => a.arriveAbs - b.arriveAbs || a.durationMin - b.durationMin,
    wait: (a, b) => a.waitMin - b.waitMin || a.durationMin - b.durationMin,
    fare: (a, b) => a.fareEstimate - b.fareEstimate || a.durationMin - b.durationMin,
    crowd: (a, b) => a.crowdLevel - b.crowdLevel || a.durationMin - b.durationMin,
    smart: (a, b) => a.score - b.score
  };
  routes.sort(sorters[sortBy] || sorters.duration); routes = routes.slice(0, 10);

  routes.forEach((r, idx) => {
    r.rank = idx + 1; r.recommended = idx === 0; r.arrive = fmtClock(r.arriveAbs); r.depart = fmtClock(r.departAbs);
    r.durationText = fmtDuration(r.durationMin); r.waitText = fmtDuration(r.waitMin);
    r.legs.forEach((l) => (l.durationText = fmtDuration(l.durationMin))); r.waits.forEach((w) => (w.text = fmtDuration(w.minutes)));
  });
  return routes;
}

module.exports = { loadTimetable, planRoutes, fmtDuration, fmtClock };
