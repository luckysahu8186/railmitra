// Live seat availability (irctc.dev), actual coach composition and live
// running status (RailRadar).
// Both are unofficial third-party APIs that need the user's own free API key:
//   IRCTC_DEV_KEY  - https://irctc.dev/dashboard (sign in with Google)
//   RAILRADAR_KEY  - https://railradar.in/developers
// Calls are made only when the user asks (one button press = one request), and
// answers are kept briefly in memory so repeated clicks don't use up the quota.

const IRCTC_URL = process.env.IRCTC_DEV_URL || "https://api.irctc.dev";
const RAILRADAR_URL = process.env.RAILRADAR_URL || "https://api.railradar.in";
const SEAT_CLASSES = ["1A", "2A", "3A", "3E", "CC", "EC", "SL"];
const QUOTAS = ["GN", "TQ", "PT", "LD"];

const cache = new Map();
async function cached(key, ttlMs, load) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await load();
  cache.set(key, { value, until: Date.now() + ttlMs });
  return value;
}

class LiveError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function getJson(url, headers) {
  let res;
  try {
    res = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(15000) });
  } catch {
    throw new LiveError(502, "Could not reach the live data service. Check your internet connection.");
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new LiveError(502, "The API key was rejected. Check the key in your .env file.");
  if (res.status === 429) throw new LiveError(429, "The free API quota is used up for now. Try again later.");
  if (!res.ok || body.success === false) throw new LiveError(502, body.error || body.message || "The live data service returned an error (" + res.status + ").");
  return body;
}

const configured = () => ({ seats: Boolean(process.env.IRCTC_DEV_KEY), coaches: Boolean(process.env.RAILRADAR_KEY), status: Boolean(process.env.RAILRADAR_KEY) });

// date: YYYY-MM-DD (the day the passenger boards at `from`).
async function seatAvailability({ train, from, to, date, cls = "3A", quota = "GN" }) {
  if (!process.env.IRCTC_DEV_KEY) throw new LiveError(503, "Seat availability is not set up. Add IRCTC_DEV_KEY to the .env file (see README).");
  if (!/^\d{5}$/.test(train || "")) throw new LiveError(400, "Invalid train number");
  if (!/^[A-Z0-9]{1,6}$/.test(from || "") || !/^[A-Z0-9]{1,6}$/.test(to || "")) throw new LiveError(400, "Invalid station code");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new LiveError(400, "Invalid date");
  if (!SEAT_CLASSES.includes(cls)) throw new LiveError(400, "Class must be one of " + SEAT_CLASSES.join(", "));
  if (!QUOTAS.includes(quota)) throw new LiveError(400, "Quota must be one of " + QUOTAS.join(", "));
  const [y, m, d] = date.split("-");
  const params = new URLSearchParams({ from, to, date: `${d}-${m}-${y}`, class: cls, quota });
  return cached(`seat:${train}:${params}`, 2 * 60 * 1000, async () => {
    const body = await getJson(`${IRCTC_URL}/api/v1/trains/${train}/availability?${params}`, { "x-api-key": process.env.IRCTC_DEV_KEY });
    const days = (body.availability || []).map((a) => ({ date: a.date, status: a.status, type: a.type }));
    return { train, trainName: body.trainName, from, to, class: cls, quota, date, today: days.find((a) => a.date === date) || null, days };
  });
}

async function coachLayout(train) {
  if (!process.env.RAILRADAR_KEY) throw new LiveError(503, "Coach details are not set up. Add RAILRADAR_KEY to the .env file (see README).");
  if (!/^\d{5}$/.test(train || "")) throw new LiveError(400, "Invalid train number");
  return cached(`coach:${train}`, 12 * 60 * 60 * 1000, async () => {
    const body = await getJson(`${RAILRADAR_URL}/v1/trains/${train}/coaches`, { Authorization: "Bearer " + process.env.RAILRADAR_KEY });
    const data = body.data || {};
    // summary looks like {"LOCO":1,"EOG":2,"2A":6,"3A":11,...}; keep passenger classes only.
    const passenger = /^(1A|2A|3A|3E|EC|CC|SL|2S|FC|EA|EV|VS|GN|UR|GS)$/;
    const counts = {};
    for (const [raw, n] of Object.entries(data.summary || {})) {
      if (!passenger.test(raw)) continue;
      const code = raw === "UR" || raw === "GS" ? "GN" : raw;
      counts[code] = (counts[code] || 0) + Number(n || 0);
    }
    const classes = Object.entries(counts).map(([code, coaches]) => ({ code, coaches }));
    return { train, trainName: data.trainName, totalCoaches: data.totalCoaches, coachPosition: data.coachPosition, classes };
  });
}

// Live running status. date: the day the train left its first station
// (YYYY-MM-DD); left out, RailRadar picks the current run.
// Docs: https://railradar.in/docs/live-train-status
async function liveStatus(train, date) {
  if (!process.env.RAILRADAR_KEY) throw new LiveError(503, "Live running status is not set up. Add RAILRADAR_KEY to the .env file (see README).");
  if (!/^\d{5}$/.test(train || "")) throw new LiveError(400, "Invalid train number");
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new LiveError(400, "Invalid date");
  const params = new URLSearchParams(date ? { date } : {});
  return cached(`live:${train}:${date || ""}`, 60 * 1000, async () => {
    const body = await getJson(`${RAILRADAR_URL}/v1/trains/${train}/live?${params}`, { Authorization: "Bearer " + process.env.RAILRADAR_KEY });
    const d = body.data || {}, cur = d.currentLocation || {};
    const halt = (h) => (h && h.stationCode ? { code: h.stationCode, name: h.stationName } : null);
    return {
      train, trainName: d.trainName, startDate: d.startDate, status: d.status, isLive: Boolean(d.isLive),
      delayMinutes: d.delayMinutes ?? cur.delayMinutes ?? null, updatedAt: d.lastUpdatedAt || null,
      current: cur.stationCode ? { code: cur.stationCode, name: cur.stationName, status: cur.status, speedKmh: cur.speedKmh ?? null, kmFromLast: cur.distanceFromLastStationKm ?? null, kmFromOrigin: cur.distanceFromOriginKm ?? null } : null,
      previousHalt: halt(d.previousHalt), nextHalt: halt(d.nextHalt),
      stops: (d.route || []).filter((r) => r.isHalt !== false).map((r) => ({ code: r.stationCode, name: r.stationName, status: r.status, platform: r.platform ?? null, km: typeof r.distance === "number" ? r.distance : null,
        scheduledArrival: r.scheduledArrival ?? null, scheduledDeparture: r.scheduledDeparture ?? null,
        actualArrival: r.actualArrival ?? null, actualDeparture: r.actualDeparture ?? null, delay: r.delayDeparture ?? r.delayArrival ?? null }))
    };
  });
}

module.exports = { seatAvailability, coachLayout, liveStatus, configured, LiveError, SEAT_CLASSES, QUOTAS };
