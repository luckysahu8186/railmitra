// Train type, usual coach classes and coach order, estimated fare per class
// and an estimated crowd level.
//
// The timetable has no coach, fare or occupancy data, so all three are
// inferred from the train's type (read from its name and number series) using
// the standard Indian Railways rakes for that type and approximate per-km
// fares. They are estimates, not official fares or live occupancy.

const CLASS_NAMES = {
  "1A": "First AC", "2A": "AC 2-tier", "3A": "AC 3-tier", "3E": "AC 3 Economy", "EC": "Executive Chair Car",
  "CC": "AC Chair Car", "SL": "Sleeper", "2S": "Second Sitting", "GN": "General (unreserved)"
};

// First match wins, so more specific types come first.
const TYPES = [
  { type: "Vande Bharat", test: /vande|\bvb\b/, classes: ["EC", "CC"], crowd: 1 },
  { type: "Rajdhani", test: /rajdhani|rajdhni|rajdani|\braj\b/, classes: ["1A", "2A", "3A"], crowd: 1 },
  { type: "Jan Shatabdi", test: /jan\s?sh/, classes: ["CC", "2S"], crowd: 2 },
  { type: "Shatabdi", test: /shatabdi|shatabadi|shtbdi|shatbi|shtb/, classes: ["EC", "CC"], crowd: 1 },
  { type: "Tejas", test: /tejas/, classes: ["EC", "CC"], crowd: 1 },
  { type: "Duronto", test: /duronto|durnto/, classes: ["1A", "2A", "3A", "SL"], crowd: 1 },
  { type: "Garib Rath", test: /garib/, classes: ["3E", "CC"], crowd: 1 },
  { type: "Humsafar", test: /humsa|humsf|hmsfr/, classes: ["3E", "3A"], crowd: 1 },
  { type: "AC Express", test: /\bac\b|sgac/, classes: ["1A", "2A", "3A"], crowd: 1 },
  { type: "Antyodaya", test: /antyod|jan\s?sadharan|jansadharan/, classes: ["GN"], crowd: 3 },
  { type: "Amrit Bharat", test: /amrit\s?bha/, classes: ["SL", "GN"], crowd: 3 },
  { type: "EMU local", test: /\bemu\b|\blocal\b|suburban/, classes: ["GN"], crowd: 3, local: true },
  { type: "MEMU", test: /memu/, classes: ["GN"], crowd: 3, local: true },
  { type: "DEMU", test: /demu/, classes: ["GN"], crowd: 3, local: true },
  { type: "Passenger", test: /passenger|passanger|\bpass\b|\bpassr\b/, classes: ["GN"], crowd: 3 }
];
// Number series used by Indian Railways for unreserved short-distance trains.
const SERIES = { 3: "EMU local", 4: "EMU local", 5: "Passenger", 6: "MEMU", 7: "DEMU", 9: "EMU local" };
const MAIL_EXPRESS = { type: "Mail/Express", classes: ["2A", "3A", "SL", "GN"], crowd: 2 };

const LEVELS = ["Low", "Moderate", "High", "Very high"];

// Approximate base fare per km, reservation charge, superfast charge and
// minimum chargeable distance, close to Indian Railways fares for 2025.
const FARES = {
  "1A": { perKm: 3.55, res: 60, sf: 75, minKm: 300 },
  "2A": { perKm: 2.1, res: 50, sf: 45, minKm: 300 },
  "3A": { perKm: 1.45, res: 40, sf: 45, minKm: 300 },
  "3E": { perKm: 1.3, res: 40, sf: 45, minKm: 300 },
  "EC": { perKm: 2.2, res: 60, sf: 75, minKm: 50 },
  "CC": { perKm: 1.1, res: 40, sf: 45, minKm: 50 },
  "SL": { perKm: 0.55, res: 20, sf: 30, minKm: 200 },
  "2S": { perKm: 0.33, res: 15, sf: 15, minKm: 50 },
  "GN": { perKm: 0.29, res: 0, sf: 15, minKm: 20 }
};
// Premium trains include catering and dynamic pricing in their fare.
const PREMIUM = { "Rajdhani": 1.2, "Duronto": 1.2, "Shatabdi": 1.2, "Vande Bharat": 1.4, "Tejas": 1.4, "Humsafar": 1.15 };
const NOT_SUPERFAST = new Set(["Mail/Express", "Antyodaya", "Amrit Bharat", "EMU local", "MEMU", "DEMU", "Passenger"]);
// Usual crowding of each class on a normal day: general is packed, sleeper
// often has waiting-list and unreserved passengers, AC classes are calm.
const CLASS_CROWD = { GN: 3, "2S": 2, SL: 2, "3E": 1, "3A": 1, CC: 1, "2A": 0, "1A": 0, EC: 0 };

function classFare(code, t, km) {
  const f = FARES[code];
  if (t.local || t.type === "Passenger") return Math.max(10, Math.ceil(km * 0.17 / 5) * 5);
  // Fares taper with distance: beyond 1,000 km each km costs about two thirds as much.
  const chargeKm = Math.max(km, f.minKm);
  let fare = (chargeKm > 1000 ? 1000 + (chargeKm - 1000) * 0.65 : chargeKm) * f.perKm * (code === "GN" ? 1 : PREMIUM[t.type] || 1);
  if (t.type === "Garib Rath") fare *= 0.65;
  fare += f.res + (NOT_SUPERFAST.has(t.type) ? 0 : f.sf);
  return Math.ceil(fare / 5) * 5;
}

// Rail distance along a list of station codes, from straight-line distances
// between halts plus 12% for curves. Returns null if any halt lacks coordinates.
function trackKm(codes, coords) {
  let km = 0;
  for (let i = 1; i < codes.length; i++) {
    const a = coords && coords[codes[i - 1]], b = coords && coords[codes[i]];
    if (!a || !b) return null;
    const rad = Math.PI / 180, dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
    km += 2 * 6371 * Math.asin(Math.sqrt(h));
  }
  return Math.round(km * 1.12);
}

function trainType(train) {
  const name = String(train.name || "").toLowerCase();
  const found = TYPES.find((t) => t.test.test(name));
  if (found) return found;
  const series = SERIES[String(train.no)[0]];
  if (series && String(train.no).length === 5) return TYPES.find((t) => t.type === series);
  if (/superfast|\bsf\b|sfast/.test(name)) return { ...MAIL_EXPRESS, type: "Superfast" };
  return MAIL_EXPRESS;
}

// depMin: minutes after midnight when the passenger boards (for peak hours).
// km: distance travelled, for fares (omitted: no fares). weekday: 0=Sun..6=Sat
// of boarding, for the weekend rush (omitted: ignored).
// Coach letters as painted on Indian Railways coaches.
const COACH_PREFIX = { "1A": "H", "2A": "A", "3A": "B", "3E": "M", CC: "C", EC: "E", SL: "S", "2S": "D" };

// Usual rake (engine end first) for a train type, sized by how long the train
// runs end to end. Real rakes vary by train and change over time.
function rakeFor(t, runMin) {
  const long = runMin == null || runMin >= 14 * 60, short = runMin != null && runMin < 6 * 60;
  const n = (cls, count) => Array.from({ length: count }, (_, i) => ({ code: cls === "GN" ? "GS" : COACH_PREFIX[cls] + (i + 1), cls }));
  const gn = (count) => Array.from({ length: count }, () => ({ code: "GS", cls: "GN" }));
  const PC = { code: "PC", kind: "pantry" }, SLR = { code: "SLR", kind: "guard" }, EOG = { code: "EOG", kind: "power" };
  switch (t.type) {
    case "Vande Bharat": return runMin != null && runMin < 5 * 60
      ? [...n("CC", 3), ...n("EC", 1), ...n("CC", 7).slice(3)]
      : [...n("CC", 7), ...n("EC", 2), ...n("CC", 14).slice(7)];
    case "Shatabdi": case "Tejas": return [EOG, ...n("EC", 1), ...n("CC", 12), EOG];
    case "Rajdhani": return [EOG, ...n("1A", 1), ...n("2A", 5), PC, ...n("3A", 11), EOG];
    case "Duronto": return [EOG, ...n("1A", 1), ...n("2A", 3), ...n("3A", 8), PC, ...n("SL", 4), EOG];
    case "AC Express": return [EOG, ...n("1A", 1), ...n("2A", 4), PC, ...n("3A", 12), EOG];
    case "Humsafar": return [EOG, ...n("3E", 4), PC, ...n("3A", 12), EOG];
    case "Garib Rath": return [EOG, ...n("3E", 12), ...n("CC", 4), EOG];
    case "Jan Shatabdi": return [SLR, ...gn(2), ...n("CC", 2), ...n("2S", 10), ...gn(2), SLR];
    case "Antyodaya": return [SLR, ...gn(18), SLR];
    case "Amrit Bharat": return [SLR, ...gn(4), ...n("SL", 12), ...(long ? [PC] : []), ...gn(4), SLR];
    case "EMU local": case "MEMU": case "DEMU": return gn(runMin != null && runMin < 90 ? 9 : 12);
    case "Passenger": return [SLR, ...gn(10), SLR];
    default: // Mail/Express and Superfast
      return short
        ? [SLR, ...gn(3), ...n("SL", 5), ...n("3A", 3), ...n("2A", 1), ...gn(1), SLR]
        : [SLR, ...gn(2), ...n("SL", long ? 8 : 6), ...(long ? [PC] : []), ...n("3A", long ? 6 : 4), ...n("2A", long ? 2 : 1), ...gn(2), SLR];
  }
}

// Coaches, pantry and food on board for a train. runMin: end-to-end running time.
function coachInfo(t, runMin) {
  const rake = rakeFor(t, runMin);
  const pantry = rake.some((c) => c.kind === "pantry");
  const counts = {};
  for (const c of rake) if (c.cls) counts[c.cls] = (counts[c.cls] || 0) + 1;
  const mealsIncluded = ["Rajdhani", "Duronto", "Shatabdi", "Vande Bharat", "Tejas"].includes(t.type);
  const food = pantry ? (mealsIncluded ? "Pantry car on board; meals are included in the fare" : "Pantry car on board; buy meals on the train")
    : mealsIncluded ? "No separate pantry car; meals are included in the fare and served at your seat"
    : t.local || t.type === "Passenger" ? "No food service on board"
    : "No pantry car; order e-catering on IRCTC or buy food at stations";
  return { rake, total: rake.length, counts, pantry, food, estimated: true };
}

function describeTrain(train, depMin, { km = null, weekday = null } = {}) {
  const t = trainType(train);
  let level = t.crowd;
  const hasGeneral = t.classes.includes("GN");
  const notes = [];
  if (t.classes.every((c) => c !== "GN")) notes.push("Fully reserved, no standing passengers");
  else if (t.classes.length === 1) notes.push("Unreserved only, seats are not guaranteed");
  else notes.push("General coaches are usually crowded; reserved coaches are not");
  const hour = Math.floor((((depMin % 1440) + 1440) % 1440) / 60);
  if (t.local && ((hour >= 7 && hour < 11) || (hour >= 17 && hour < 21))) { level += 1; notes.push("Office rush hours"); }
  const weekend = hasGeneral && !t.local && (weekday === 5 || weekday === 0);
  if (weekend) { level += 1; notes.push(weekday === 5 ? "Friday travel is busier" : "Sunday travel is busier"); }
  if (String(train.no).startsWith("0")) notes.push("Special train");
  level = Math.min(level, LEVELS.length) - 1;
  const classes = t.classes.map((code) => {
    // Unreserved-only trains share the train's level; otherwise use the class's usual level.
    let c = t.classes.length === 1 ? level : CLASS_CROWD[code];
    if (weekend && code !== "GN" && c < 3) c += code === "SL" || code === "2S" ? 1 : 0;
    return { code, name: CLASS_NAMES[code], fare: km == null ? null : classFare(code, t, km), crowd: { level: c, label: LEVELS[c] } };
  });
  const stops = train.stops || [];
  const runMin = stops.length > 1 && typeof stops[0].dep === "number" ? stops[stops.length - 1].arr - stops[0].dep : null;
  return {
    trainType: t.type,
    coaches: coachInfo(t, runMin),
    km,
    classes,
    crowd: { level, label: LEVELS[level], note: notes.join(". "), estimated: true }
  };
}

module.exports = { describeTrain, trackKm, CLASS_NAMES };
