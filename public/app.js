const $ = (id) => document.getElementById(id);
let stations = {};
let popularity = {}; // station code -> number of trains stopping there (busy stations rank first)
let lastData = null;
let liveCfg = {}; // which live services have keys (from /api/health)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const saved = () => JSON.parse(localStorage.getItem("railmitra-saved") || "[]");
const storeSaved = (v) => localStorage.setItem("railmitra-saved", JSON.stringify(v));
const stationLabel = (code) => stations[code] ? stations[code] + " (" + code + ")" : code;
// Turn whatever the user typed (code, name, or "Name (CODE)") into a station code, or null if unknown.
function resolveStation(text) {
  const t = String(text || "").trim();
  if (!t) return null;
  const m = t.match(/\(([A-Za-z0-9]+)\)\s*$/);
  if (m && stations[m[1].toUpperCase()]) return m[1].toUpperCase();
  if (stations[t.toUpperCase()]) return t.toUpperCase();
  const low = t.toLowerCase();
  const exact = Object.keys(stations).find((c) => stations[c].toLowerCase() === low);
  if (exact) return exact;
  const hits = suggestStations(t);
  if (hits.length === 1 || (hits.length > 1 && hits[0].score < hits[1].score)) return hits[0].code;
  // Close match (e.g. "bhopal"): take the busiest matching station; the box is
  // then filled with its full name so the user can see which one was used.
  if (hits.length && hits[0].score <= 2 && popularity[hits[0].code] > 0) return hits[0].code;
  return null;
}

// Edit distance, used to forgive small spelling mistakes ("itasi", "bhoapl").
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
// Lower score = better match. null = no match.
function matchScore(q, code, name) {
  const n = name.toLowerCase(), c = code.toLowerCase();
  if (c === q || n === q) return 0;
  if (n.startsWith(q) || c.startsWith(q)) return 1;
  if (n.split(/\s+/).some((w) => w.startsWith(q))) return 2;
  if (n.includes(q) || c.includes(q)) return 3;
  let i = 0; for (const ch of n) if (ch === q[i]) i++;
  if (q.length >= 3 && i === q.length && n[0] === q[0]) return 4; // letters in order, e.g. "itasi" / "jhns"
  if (q.length >= 3) {
    const allowed = q.length >= 6 ? 2 : 1;
    const best = Math.min(editDistance(q, n), editDistance(q, n.slice(0, q.length)), ...n.split(/\s+/).map((w) => editDistance(q, w)));
    if (best <= allowed) return 5 + best;
  }
  return null;
}
// Score 0-3 (exact / starts with / word starts with / contains) is cheap; the
// spelling-mistake checks (4+) only run when there are too few cheap matches.
function quickScore(q, code, name) {
  const n = name.toLowerCase(), c = code.toLowerCase();
  if (c === q || n === q) return 0;
  if (n.startsWith(q) || c.startsWith(q)) return 1;
  if (n.includes(" " + q)) return 2;
  if (n.includes(q) || c.includes(q)) return 3;
  return null;
}
function suggestStations(text, limit = 8) {
  const q = String(text || "").trim().toLowerCase().replace(/\s*\([^)]*\)?\s*$/, "");
  const all = Object.keys(stations);
  const rank = (a, b) => a.score - b.score || (popularity[b.code] || 0) - (popularity[a.code] || 0) || stations[a.code].localeCompare(stations[b.code]);
  if (!q) return all.map((code) => ({ code, score: 9 })).sort(rank).slice(0, limit);
  let hits = all.map((code) => ({ code, score: quickScore(q, code, stations[code]) })).filter((x) => x.score !== null);
  if (hits.length < limit) {
    const seen = new Set(hits.map((x) => x.code));
    for (const code of all) {
      if (seen.has(code)) continue;
      const score = matchScore(q, code, stations[code]);
      if (score !== null) hits.push({ code, score });
    }
  }
  return hits.sort(rank).slice(0, limit);
}
// Why a typed station could not be used (shown when searching).
function stationProblem(text) {
  const t = String(text || "").trim();
  if (!t) return "Please enter both stations.";
  return suggestStations(t).length
    ? "Several stations match \"" + t + "\". Please pick one from the suggestions."
    : "We couldn't find a station called \"" + t + "\". Try the station code or another spelling.";
}

function setupStationInput(id) {
  const input = $(id), list = $(id + "-suggest");
  let items = [], active = -1;
  const close = () => { list.hidden = true; active = -1; input.setAttribute("aria-expanded", "false"); };
  const pick = (code) => { input.value = stationLabel(code); close(); };
  const highlight = () => list.querySelectorAll("li[data-code]").forEach((li, i) => li.classList.toggle("active", i === active));
  const render = () => {
    items = suggestStations(input.value); active = items.length ? 0 : -1;
    list.innerHTML = items.length
      ? (input.value.trim() ? '' : '<li class="suggest-head" role="presentation">Popular stations</li>') + items.map((x) => '<li role="option" data-code="' + esc(x.code) + '"><span>' + esc(stations[x.code]) + '</span><small>' + esc(x.code) + '</small></li>').join("")
      : '<li class="none">No station matches "' + esc(input.value.trim()) + '"</li>';
    list.hidden = false; input.setAttribute("aria-expanded", "true"); highlight();
  };
  input.addEventListener("input", render);
  input.addEventListener("focus", () => { input.select(); render(); });
  input.addEventListener("blur", () => setTimeout(close, 120));
  input.addEventListener("keydown", (e) => {
    if (list.hidden && (e.key === "ArrowDown" || e.key === "ArrowUp")) { render(); e.preventDefault(); return; }
    if (e.key === "ArrowDown" && items.length) { active = (active + 1) % items.length; highlight(); e.preventDefault(); }
    else if (e.key === "ArrowUp" && items.length) { active = (active - 1 + items.length) % items.length; highlight(); e.preventDefault(); }
    else if (e.key === "Enter" && !list.hidden && active >= 0) { pick(items[active].code); e.preventDefault(); }
    else if (e.key === "Escape") close();
  });
  list.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li[data-code]"); if (!li) return;
    e.preventDefault(); pick(li.dataset.code);
  });
}
setupStationInput("from"); setupStationInput("to");
function isoDate(d) { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); }

async function init() {
  const res = await fetch("/api/stations");
  const list = await res.json();
  stations = list.reduce((map, station) => (map[station.code] = station.name, map), {});
  popularity = list.reduce((map, station) => (map[station.code] = station.trains || 0, map), {});
  fetch("/api/health").then((r) => r.json()).then((h) => {
    liveCfg = h.live || {};
    $("heroStats").textContent = h.stations.toLocaleString("en-IN") + " stations · " + h.trains.toLocaleString("en-IN") + " trains · direct and connecting journeys";
  }).catch(() => {});
  const d = new Date(); d.setDate(d.getDate() + 1); $("date").value = isoDate(d);
  setSortTab();
  renderQuickDates(); updateSavedCount();
}

// Seven days as calendar tiles, starting today (or a few days before the chosen
// date when it is further ahead), never in the past.
function renderQuickDates() {
  const todayIso = isoDate(new Date()), chosen = $("date").value;
  const start = new Date(todayIso + "T12:00:00"), picked = new Date((chosen || todayIso) + "T12:00:00");
  if ((picked - start) / 864e5 > 6) start.setTime(picked.getTime() - 3 * 864e5);
  $("quickDates").innerHTML = Array.from({ length: 7 }, (_, n) => {
    const d = new Date(start); d.setDate(d.getDate() + n);
    const val = isoDate(d), diff = Math.round((d - new Date(todayIso + "T12:00:00")) / 864e5);
    const top = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : d.toLocaleDateString("en-IN", { weekday: "short" });
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    return '<button type="button" class="date-chip' + (val === chosen ? ' active' : '') + (weekend ? ' weekend' : '') + '" data-date="' + val + '" aria-pressed="' + (val === chosen) + '" aria-label="' + d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" }) + '">' +
      '<small>' + top + '</small><b>' + d.getDate() + '</b><span>' + d.toLocaleDateString("en-IN", { month: "short" }) + '</span></button>';
  }).join("");
  document.querySelectorAll(".date-chip").forEach((b) => b.onclick = () => { $("date").value = b.dataset.date; renderQuickDates(); $("search").requestSubmit(); });
  if (chosen) $("dateText").textContent = new Date(chosen + "T12:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}

// Calendar for the journey date (the browser's own picker can't be styled).
// Past days are disabled; arrow keys move, Enter picks, Escape closes.
const calState = { view: null };
const MONTHS_FMT = { month: "long", year: "numeric" };
function renderCal(focusIso) {
  const today = isoDate(new Date()), chosen = $("date").value, view = calState.view;
  const first = new Date(view.getFullYear(), view.getMonth(), 1, 12);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const atStart = isoDate(first).slice(0, 7) <= today.slice(0, 7);
  let cells = "";
  for (let i = 0; i < lead; i++) cells += '<span></span>';
  for (let d = 1; d <= days; d++) {
    const dt = new Date(view.getFullYear(), view.getMonth(), d, 12), iso = isoDate(dt);
    const cls = ["cal-day", iso === chosen && "selected", iso === today && "today", (dt.getDay() === 0 || dt.getDay() === 6) && "weekend"].filter(Boolean).join(" ");
    cells += '<button type="button" class="' + cls + '" data-day="' + iso + '"' + (iso < today ? ' disabled' : '') + ' tabindex="' + (iso === (focusIso || chosen) ? 0 : -1) + '" aria-label="' + dt.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" }) + '"' + (iso === chosen ? ' aria-pressed="true"' : '') + '>' + d + '</button>';
  }
  const tomorrow = isoDate(new Date(Date.now() + 864e5));
  $("cal").innerHTML = '<div class="cal-head"><button type="button" class="cal-nav" data-cal-nav="-1" aria-label="Previous month"' + (atStart ? ' disabled' : '') + '>‹</button><b>' + first.toLocaleDateString("en-IN", MONTHS_FMT) + '</b><button type="button" class="cal-nav" data-cal-nav="1" aria-label="Next month">›</button></div>' +
    '<div class="cal-week">' + ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((w) => '<span>' + w + '</span>').join("") + '</div>' +
    '<div class="cal-grid">' + cells + '</div>' +
    '<div class="cal-foot"><button type="button" data-day="' + today + '">Today</button><button type="button" data-day="' + tomorrow + '">Tomorrow</button></div>';
  if (focusIso) { const b = $("cal").querySelector('[data-day="' + focusIso + '"].cal-day'); if (b) b.focus(); }
}
function openCal() {
  const chosen = $("date").value || isoDate(new Date());
  const d = new Date(chosen + "T12:00:00"); calState.view = new Date(d.getFullYear(), d.getMonth(), 1, 12);
  $("cal").hidden = false; $("dateBtn").setAttribute("aria-expanded", "true"); renderCal(chosen);
}
function closeCal(focusBtn) {
  if ($("cal").hidden) return;
  $("cal").hidden = true; $("dateBtn").setAttribute("aria-expanded", "false");
  if (focusBtn) $("dateBtn").focus();
}
$("dateBtn").addEventListener("click", () => ($("cal").hidden ? openCal() : closeCal()));
$("cal").addEventListener("click", (e) => {
  const nav = e.target.closest("[data-cal-nav]");
  if (nav) { calState.view = new Date(calState.view.getFullYear(), calState.view.getMonth() + Number(nav.dataset.calNav), 1, 12); renderCal(); return; }
  const day = e.target.closest("[data-day]");
  if (day && !day.disabled) {
    $("date").value = day.dataset.day; renderQuickDates(); closeCal(true);
    if (lastData && resolveStation($("from").value) && resolveStation($("to").value)) $("search").requestSubmit();
  }
});
$("cal").addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeCal(true); return; }
  const cur = e.target.closest(".cal-day"); if (!cur) return;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]; if (!step) return;
  e.preventDefault();
  const next = new Date(cur.dataset.day + "T12:00:00"); next.setDate(next.getDate() + step);
  const iso = isoDate(next); if (iso < isoDate(new Date())) return;
  if (next.getMonth() !== calState.view.getMonth()) calState.view = new Date(next.getFullYear(), next.getMonth(), 1, 12);
  renderCal(iso);
});
document.addEventListener("mousedown", (e) => { if (!e.target.closest(".seg-date")) closeCal(); });

$("swap").onclick = () => { const a = $("from").value; $("from").value = $("to").value; $("to").value = a; };
$("advancedToggle").onclick = () => {
  const open = $("advanced").classList.toggle("open");
  $("advancedToggle").setAttribute("aria-expanded", open);
  $("advancedToggle").innerHTML = (open ? "Fewer" : "More") + ' options <span>' + (open ? "－" : "＋") + '</span>';
};
function setSortTab() { document.querySelectorAll("[data-sort]").forEach((b) => b.classList.toggle("active", b.dataset.sort === $("sortBy").value)); }
document.querySelectorAll("[data-sort]").forEach((b) => b.onclick = () => {
  $("sortBy").value = b.dataset.sort; setSortTab();
  if (lastData) $("search").requestSubmit();
});
$("printBtn").onclick = () => window.print();
// Saved journeys open as a panel under the heart in the nav.
$("savedBtn").onclick = () => { const open = $("savedPanel").hidden; $("savedPanel").hidden = !open; $("savedBtn").setAttribute("aria-expanded", open); if (open) renderSaved(); };
document.addEventListener("mousedown", (e) => { if (!$("savedPanel").hidden && !e.target.closest("#savedPanel, #savedBtn")) { $("savedPanel").hidden = true; $("savedBtn").setAttribute("aria-expanded", "false"); } });
$("clearSaved").onclick = () => { storeSaved([]); updateSavedCount(); renderSaved(); syncSaveButtons(); toast("Saved journeys cleared"); };
function updateSavedCount() { const n = saved().length; $("savedCount").textContent = n; $("savedCount").dataset.count = n; }

// Saved journeys as small tickets: codes, date, times, fare; open or remove.
function renderSaved() {
  const list = saved(), today = isoDate(new Date());
  const head = '<div class="sv-head"><span>Saved journeys' + (list.length ? ' <b>' + list.length + '</b>' : '') + '</span>' + (list.length ? '<button type="button" class="sv-clear" data-sv-clear>Clear all</button>' : '') + '</div>';
  if (!list.length) {
    $("savedPanel").innerHTML = head + '<div class="sv-empty"><span class="sv-empty-icon" aria-hidden="true">♡</span><b>No saved journeys yet</b><span>Tap the heart on any journey to keep it here for later.</span></div>';
    return;
  }
  $("savedPanel").innerHTML = head + '<ul class="sv-list">' + list.map((x, i) => {
    const r = x.route || {}, past = x.date < today;
    const day = new Date(x.date + "T12:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
    const times = r.depart && r.arrive ? esc(r.depart.time) + ' → ' + esc(r.arrive.time) + (r.arrive.dayOffset ? '<sup>+' + r.arrive.dayOffset + 'd</sup>' : '') : '';
    return '<li class="sv-item' + (past ? ' past' : '') + '">' +
      '<button type="button" class="sv-open" data-load="' + i + '" aria-label="Open ' + esc(x.from) + ' to ' + esc(x.to) + ' on ' + day + '">' +
        '<span class="sv-codes">' + esc(x.fromCode || "") + '<i></i>' + esc(x.toCode || "") + (r.changes != null ? '<em>' + (r.changes ? r.changes + ' change' + (r.changes > 1 ? 's' : '') : 'Direct') + '</em>' : '') + '</span>' +
        '<span class="sv-names">' + esc(x.from) + ' → ' + esc(x.to) + '</span>' +
        '<span class="sv-meta"><span class="sv-date">' + day + (past ? ' · Past' : '') + '</span>' + (times ? '<span>' + times + '</span>' : '') +
          (r.durationText ? '<span>' + esc(r.durationText) + '</span>' : '') + '</span>' +
      '</button>' +
      '<div class="sv-side">' + (r.fareEstimate ? '<b>₹' + r.fareEstimate + '</b>' : '') +
        '<button type="button" class="sv-del" data-del="' + i + '" aria-label="Remove this journey" title="Remove">×</button></div></li>';
  }).join("") + '</ul>';
}
$("savedPanel").addEventListener("click", (e) => {
  const list = saved();
  const del = e.target.closest("[data-del]"), open = e.target.closest("[data-load]"), clear = e.target.closest("[data-sv-clear]");
  if (clear) { storeSaved([]); updateSavedCount(); renderSaved(); syncSaveButtons(); return; }
  if (del) { list.splice(Number(del.dataset.del), 1); storeSaved(list); updateSavedCount(); renderSaved(); syncSaveButtons(); return; }
  if (open) {
    const x = list[Number(open.dataset.load)];
    if (x.fromCode) $("from").value = stationLabel(x.fromCode);
    if (x.toCode) $("to").value = stationLabel(x.toCode);
    $("date").value = x.date; renderQuickDates();
    pendingJourney = x.route ? x.route.rank : null;
    $("savedPanel").hidden = true; $("savedBtn").setAttribute("aria-expanded", "false");
    $("search").requestSubmit();
  }
});
// Keep the hearts on the result cards in step with the saved list.
function syncSaveButtons() {
  if (!lastData) return;
  const keys = saved().map((x) => x.key);
  document.querySelectorAll("[data-save]").forEach((b) => {
    const on = keys.includes(lastData.from + '-' + lastData.to + '-' + lastData.date + '-' + b.dataset.save);
    b.classList.toggle("saved", on); b.textContent = on ? "♥" : "♡"; b.setAttribute("aria-pressed", on);
  });
}

function saveRoute(route) {
  const list = saved();
  const fromCode = resolveStation($("from").value), toCode = resolveStation($("to").value);
  const key = fromCode + '-' + toCode + '-' + $("date").value + '-' + route.rank;
  const existing = list.findIndex((x) => x.key === key);
  if (existing >= 0) list.splice(existing, 1);
  else list.unshift({ key, from: stations[fromCode], to: stations[toCode], fromCode, toCode, date: $("date").value, route });
  storeSaved(list.slice(0, 12)); updateSavedCount();
  return existing < 0;
}

$("search").onsubmit = async (e) => {
  e.preventDefault();
  const fromCode = resolveStation($("from").value), toCode = resolveStation($("to").value);
  const bad = !fromCode ? $("from").value : !toCode ? $("to").value : null;
  if (bad !== null) {
    $("status").textContent = stationProblem(bad);
    $("status").className = "error"; $("eyebrowResult").textContent = "ACTION REQUIRED"; $("results").innerHTML = ""; $("toolbar").hidden = true; $("flex").hidden = true; showResults(); return;
  }
  $("from").value = stationLabel(fromCode); $("to").value = stationLabel(toCode);
  const params = new URLSearchParams({ from: fromCode, to: toCode, date: $("date").value, sortBy: $("sortBy").value, maxChanges: $("maxChanges").value });
  if ($("arriveBy").value) params.set("arriveBy", $("arriveBy").value);
  $("status").textContent = "Finding the best connections..."; $("status").className = "";
  $("eyebrowResult").textContent = "SEARCHING";
  if (lastData && $("results").querySelector(".route")) $("results").classList.add("busy");
  else $("results").innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
  document.querySelector(".primary").classList.add("loading");
  try {
    const res = await fetch("/api/search?" + params); const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Search failed");
    lastData = data; renderResults(data); renderQuickDates(); showResults();
    $("shareBtn").hidden = false;
    if (data.count) loadFlex(data); else $("flex").hidden = true;
  } catch (err) { $("status").textContent = err.message; $("status").className = "error"; $("eyebrowResult").textContent = "ACTION REQUIRED"; $("results").innerHTML = ""; showResults(); }
  finally { document.querySelector(".primary").classList.remove("loading"); $("results").classList.remove("busy"); }
};

// The hero becomes a search band, so the results sit right under it.
function showResults() {
  document.body.classList.add("searched");
  if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: "smooth" });
}

function clock(c) { return esc(c.time) + (c.dayOffset > 0 ? ' <small>+' + c.dayOffset + 'd</small>' : ''); }

const name = (code) => esc(stations[code] || code);
const crowdClass = ["low", "moderate", "high", "very-high"];
const crowdPill = (c, prefix) => '<span class="crowd ' + crowdClass[c.level] + '" title="' + (c.note ? esc(c.note) + '. ' : '') + 'Estimate, not live data."><i></i>' + (prefix || '') + esc(c.label) + ' crowd</span>';
const SEAT_CLASSES = ["1A", "2A", "3A", "3E", "CC", "EC", "SL"];
const addDays = (date, n) => { const d = new Date(date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const shortDate = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const classOptions = (codes) => { const list = SEAT_CLASSES.filter((c) => codes.includes(c)); const pick = ["3A", "SL", "CC"].find((c) => list.includes(c)) || list[0]; return list.map((c) => '<option' + (c === pick ? ' selected' : '') + '>' + c + '</option>').join(""); };
// Live box under each leg: real coaches (RailRadar) and seat availability (irctc.dev), loaded on demand.
function liveBox(leg, date) {
  const codes = leg.classes.map((c) => c.code);
  const reservable = codes.some((c) => SEAT_CLASSES.includes(c));
  const attrs = ' data-train="' + esc(leg.trainNo) + '" data-from="' + esc(leg.from) + '" data-to="' + esc(leg.to) + '" data-date="' + addDays(date, leg.dep.dayOffset) + '"';
  return '<div class="live-box"' + attrs + '><div class="live-row">' +
    (reservable
      ? '<select class="live-class" aria-label="Class">' + classOptions(codes) + '</select><select class="live-quota" aria-label="Quota"><option value="GN">General quota</option><option value="TQ">Tatkal</option><option value="PT">Premium Tatkal</option><option value="LD">Ladies</option></select><button type="button" class="live-btn primary-sm" data-act="seats">Check seats</button>'
      : '<span class="live-hint">Unreserved train: no seat booking. Buy a general ticket at the counter or on the UTS app.</span>') +
    '<button type="button" class="live-btn" data-act="coaches">Actual coaches</button></div><div class="live-out" data-out="coaches" aria-live="polite"></div><div class="live-out" data-out="seats" aria-live="polite"></div></div>';
}
const seatKind = (a) => { const t = (a.type || a.status || "").toUpperCase(); return /AVAIL/.test(t) ? "ok" : /RAC/.test(t) ? "rac" : /WL|WAIT/.test(t) ? "wl" : "na"; };
async function runLive(btn) {
  const box = btn.closest(".live-box"), out = box.querySelector('[data-out="' + btn.dataset.act + '"]'), d = box.dataset;
  btn.disabled = true; out.innerHTML = '<span class="live-hint">Loading live data…</span>';
  try {
    if (btn.dataset.act === "seats") {
      const params = new URLSearchParams({ train: d.train, from: d.from, to: d.to, date: d.date, class: box.querySelector(".live-class").value, quota: box.querySelector(".live-quota").value });
      const res = await fetch("/api/availability?" + params); const r = await res.json();
      if (!res.ok) throw new Error(r.error);
      const main = r.today || r.days[0];
      const next = r.days.filter((a) => a.date > d.date).slice(0, 5);
      out.innerHTML = main
        ? '<div class="seat-main"><span class="seat ' + seatKind(main) + '">' + esc(main.status) + '</span><span>' + esc(r.class) + ' · ' + esc(r.quota) + ' · ' + shortDate(main.date) + (r.today ? '' : ' (nearest date returned)') + '</span></div>' +
          (next.length ? '<div class="seat-days">' + next.map((a) => '<span class="seat ' + seatKind(a) + '" title="' + esc(a.status) + '">' + shortDate(a.date) + ': ' + esc(a.status) + '</span>').join("") + '</div>' : '') +
          '<p class="live-src">Live from irctc.dev (unofficial). Book on IRCTC.</p>'
        : '<span class="live-hint">No availability returned for this date.</span>';
    } else {
      const res = await fetch("/api/coaches/" + encodeURIComponent(d.train)); const r = await res.json();
      if (!res.ok) throw new Error(r.error);
      if (!r.classes.length) { out.innerHTML = '<span class="live-hint">No coach details found for this train.</span>'; return; }
      out.innerHTML = '<div class="coach-list">' + r.classes.map((c) => '<span class="cls real">' + esc(c.code) + ' × ' + c.coaches + '</span>').join("") + (r.totalCoaches ? '<span class="live-hint">' + r.totalCoaches + ' coaches in all</span>' : '') + '</div><p class="live-src">Actual coach composition from RailRadar.</p>';
      const sel = box.querySelector(".live-class"), codes = r.classes.map((c) => c.code);
      if (sel && codes.some((c) => SEAT_CLASSES.includes(c))) sel.innerHTML = classOptions(codes);
    }
  } catch (err) {
    out.innerHTML = '<span class="live-err">' + esc(err.message || "Live data failed") + '</span>';
  } finally { btn.disabled = false; }
}
$("results").addEventListener("click", (e) => { const b = e.target.closest(".live-box .live-btn"); if (b) runLive(b); });
const classChips = (leg) => leg.classes.map((c) => '<span class="cls" title="' + esc(c.name) + '">' + esc(c.code) + '</span>').join("");
// Fare and usual crowd for every class of a train, cheapest first.
const fareRows = (t) => [...t.classes].sort((a, b) => a.fare - b.fare).map((c) => '<div class="fare-row"><span class="cls">' + esc(c.code) + '</span><span class="fare-name">' + esc(c.name) + '</span><b>₹' + c.fare + '</b>' + crowdPill(c.crowd) + '</div>').join("");
const classTable = (t, title) => !t.classes.some((c) => c.fare != null) ? '' :
  '<div class="fare-table"><div class="fare-head"><span>' + esc(title) + '</span>' + (t.km ? '<small>about ' + t.km + ' km</small>' : '') + '</div>' + fareRows(t) + '</div>';
// Usual coach order from the engine, with pantry car and food on board.
const COACH_NAMES = { "1A": "First AC", "2A": "AC 2-tier", "3A": "AC 3-tier", "3E": "AC 3 Economy", EC: "Executive Chair Car", CC: "AC Chair Car", SL: "Sleeper", "2S": "Second Sitting", GN: "General (unreserved)" };
const KIND_NAMES = { pantry: "Pantry car (kitchen)", guard: "Guard, luggage and divyang coach", power: "Power car (generator)" };
function coachStrip(t) {
  const c = t.coaches; if (!c) return '';
  const local = c.rake.every((x) => x.cls === "GN") && !c.rake.some((x) => x.kind);
  const coach = (x, i) => '<span class="coach ' + (x.kind ? 'k-' + x.kind : 'c-' + x.cls) + '" title="Coach ' + (i + 1) + ': ' + esc(x.code) + ' · ' + esc(x.kind ? KIND_NAMES[x.kind] : COACH_NAMES[x.cls]) + '">' + '' + esc(x.code) + '</span>';
  const order = ["1A", "2A", "3A", "3E", "EC", "CC", "SL", "2S", "GN"].filter((k) => c.counts[k]);
  return '<div class="rake-box"><div class="rake-head"><b>Coach layout</b><small>' + c.total + ' coaches · usual order from the ' + (local ? 'front' : 'engine') + '</small>' +
    '<span class="pantry ' + (c.pantry ? 'yes' : 'no') + '">' + (c.pantry ? 'Pantry car' : 'No pantry car') + '</span></div>' +
    '<div class="rake"><span class="coach loco" title="' + (local ? 'Front of the train' : 'Engine') + '">' + (local ? '▶' : '🚆') + '</span>' + c.rake.map(coach).join("") + '</div>' +
    '<div class="rake-legend">' + order.map((k) => '<span><i class="coach c-' + k + '"></i>' + c.counts[k] + ' × ' + esc(COACH_NAMES[k]) + '</span>').join("") +
    (c.pantry ? '<span><i class="coach k-pantry"></i>Pantry</span>' : '') + '</div>' +
    '<p class="food">' + esc(c.food) + '.</p></div>';
}

// Every train in the results, most crowded first.
function crowdBoard(routes) {
  const seen = new Map();
  for (const r of routes) for (const l of r.legs) if (!seen.has(l.trainNo)) seen.set(l.trainNo, l);
  const list = [...seen.values()].sort((a, b) => b.crowd.level - a.crowd.level || a.trainNo.localeCompare(b.trainNo));
  return '<details class="crowd-board"><summary>Crowd by train <small>' + list.length + ' train' + (list.length > 1 ? 's' : '') + ', most crowded first</small></summary>' +
    list.map((l) => '<div class="cb-row"><b>' + esc(l.trainNo) + '</b><span>' + esc(l.trainName) + '<small>' + esc(l.trainType) + ' · ' + esc(l.crowd.note) + '</small></span>' + crowdPill(l.crowd) + '</div>').join("") +
    '</details>';
}

// Running days: weekday 0=Sun..6=Sat, shown Monday first.
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], WEEK = [1, 2, 3, 4, 5, 6, 0];
const daysText = (days) => (days.length === 7 ? "Daily" : WEEK.filter((d) => days.includes(d)).map((d) => DAY_NAMES[d]).join(", "));
const CAL_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
const dayChips = (days, label) => '<div class="days-row"><span class="days-label">' + CAL_ICON + label + '</span>' +
  (days.length === 7 ? '<span class="days-daily">✓ Runs daily</span>'
    : '<span class="days" aria-label="Runs on ' + daysText(days) + '">' + WEEK.map((d) => '<i class="' + (days.includes(d) ? 'on' : '') + '" title="' + DAY_NAMES[d] + (days.includes(d) ? ': runs' : ': does not run') + '">' + DAY_NAMES[d] + '</i>').join("") + '</span>' +
      '<span class="days-text">' + days.length + ' day' + (days.length > 1 ? 's' : '') + ' a week</span>') + '</div>';

// Stops between boarding and alighting, folded away by default.
function haltList(halts) {
  const mid = halts.slice(1, -1);
  if (!mid.length) return '<p class="halts-none">Non-stop between these stations</p>';
  return '<details class="halts"><summary>' + mid.length + ' stop' + (mid.length > 1 ? 's' : '') + ' in between</summary><ol>' +
    mid.map((h) => '<li><span class="t">' + (h.arr ? clock(h.arr) : '') + '</span><span>' + name(h.station) + ' <small class="stn-code">' + esc(h.station) + '</small></span></li>').join("") + '</ol></details>';
}

function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), 2600);
}

// Route map (Leaflet + OpenStreetMap), loaded only when first needed.
let leafletReady = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  return (leafletReady ||= new Promise((resolve, reject) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css";
    const js = document.createElement("script"); js.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
    js.onload = resolve; js.onerror = () => { leafletReady = null; reject(new Error("The map needs an internet connection.")); };
    document.head.append(css, js);
  }));
}
const LEG_COLORS = ["#4f46e5", "#f26b1d", "#0d9488", "#db2777"];
// Quiet grey basemap (Esri, no key needed) that follows the light/dark theme,
// with place names on a separate layer so the train lines stay readable.
// Satellite imagery with place names on top (default), or the street map;
// a small switch on the map flips between them and remembers the choice.
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/";
const ATTR = "Imagery &copy; Esri, Maxar, Earthstar Geographics &middot; Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors";
let mapStyle = "satellite";
try { mapStyle = localStorage.getItem("railmitra-map") || "satellite"; } catch { /* storage blocked */ }
const allMaps = new Set();
function styleLayers(style) {
  if (style === "satellite") return [
    L.tileLayer(ESRI + "World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 18, attribution: ATTR }),
    L.tileLayer(ESRI + "Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { maxZoom: 18, pane: "labels" })
  ];
  if (document.body.classList.contains("dark")) return [
    L.tileLayer(ESRI + "Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16, attribution: ATTR }),
    L.tileLayer(ESRI + "Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16, pane: "labels", opacity: .9 })
  ];
  return [L.tileLayer(ESRI + "World_Street_Map/MapServer/tile/{z}/{y}/{x}", { maxZoom: 17, attribution: ATTR })];
}
function setMapStyle(map, style) {
  (map._rmLayers || []).forEach((l) => map.removeLayer(l));
  map._rmLayers = styleLayers(style); map._rmLayers.forEach((l) => l.addTo(map));
  map.getContainer().classList.toggle("is-satellite", style === "satellite");
  const box = map._rmSwitch; if (box) box.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.style === style));
}
let MapSwitch = null; // made once Leaflet has loaded
const makeMapSwitch = () => L.Control.extend({
  options: { position: "topleft" },
  onAdd(map) {
    const box = L.DomUtil.create("div", "map-switch");
    box.innerHTML = '<button type="button" data-style="satellite">Satellite</button><button type="button" data-style="map">Map</button>';
    L.DomEvent.disableClickPropagation(box);
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-style]"); if (!b) return;
      mapStyle = b.dataset.style; try { localStorage.setItem("railmitra-map", mapStyle); } catch { /* ignore */ }
      allMaps.forEach((m) => setMapStyle(m, mapStyle));
    });
    map._rmSwitch = box; return box;
  }
});
const addTiles = (map) => {
  // Place names sit above the imagery but below the route lines and pins.
  if (!map.getPane("labels")) { const pane = map.createPane("labels"); pane.style.zIndex = 350; pane.style.pointerEvents = "none"; }
  // Keep the map sized to its box when the layout changes (resize, rotate, panel open).
  if (window.ResizeObserver && !map._rmResize) { let t = 0; map._rmResize = new ResizeObserver(() => { map.invalidateSize({ pan: false }); clearTimeout(t); t = setTimeout(() => map._rmFit && map._rmFit(), 150); }); map._rmResize.observe(map.getContainer()); }
  allMaps.add(map); map.on("unload", () => allMaps.delete(map));
  MapSwitch ||= makeMapSwitch();
  new MapSwitch().addTo(map);
  setMapStyle(map, mapStyle);
};
const pinIcon = (label, color, ring) => L.divIcon({ className: "", iconSize: [26, 26], iconAnchor: [13, 13],
  html: '<span class="map-pin' + (ring ? ' ring' : '') + '" style="--c:' + color + '">' + label + '</span>' });
// Teardrop pins for the start, each change and the end of a journey, each
// with a label card: what happens there, the station and the time.
const PIN_GLYPH = {
  start: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="13" rx="3"/><path d="M5 10h14M9 20l-2 2M15 20l2 2"/></svg>',
  change: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/></svg>',
  end: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>'
};
const stopPin = (kind) => L.divIcon({ className: "", iconSize: [34, 44], iconAnchor: [17, 42], html: '<span class="tear-pin ' + kind + '"><i>' + PIN_GLYPH[kind] + '</i></span>' });
const tClock = (c) => c.time + (c.dayOffset ? ' <sup>+' + c.dayOffset + 'd</sup>' : '');
// legs: [{label, halts: [{station, arr, dep}]}]
async function drawMap(el, legs, coordsOf) {
  el.hidden = false; el.innerHTML = '<span class="live-hint">Loading map…</span>';
  try { await loadLeaflet(); } catch (err) { el.innerHTML = '<span class="live-err">' + esc(err.message) + '</span>'; return; }
  el.innerHTML = "";
  const map = L.map(el, { scrollWheelZoom: false });
  el._lmap = map;
  addTiles(map);
  const all = [];
  legs.forEach((leg, i) => {
    const color = LEG_COLORS[i % LEG_COLORS.length];
    const pts = leg.halts.map((h) => coordsOf(h.station)).filter(Boolean);
    all.push(...pts);
    L.polyline(pts, { color, weight: 5, opacity: 0.85 }).addTo(map).bindTooltip(leg.label);
    leg.halts.forEach((h, k) => {
      const c = coordsOf(h.station); if (!c) return;
      const end = k === 0 || k === leg.halts.length - 1;
      const time = h.dep ? "dep " + h.dep.time : h.arr ? "arr " + h.arr.time : "";
      L.circleMarker(c, { radius: end ? 7 : 3.5, color, weight: 2, fillColor: end ? "#fff" : color, fillOpacity: 1 }).addTo(map)
        .bindTooltip(esc(stations[h.station] || h.station) + (time ? " · " + time : ""));
    });
  });
  map._rmFit = () => all.length && map.fitBounds(all, { padding: [24, 24] });
  map._rmFit();
  const box = el.closest(".train-card")?.querySelector(".status-box");
  if (box && box._pos) placeTrain(map, box._pos);
}
// Journey map beside the ticket carousel: every train's line, with the
// shown ticket's train highlighted and framed.
const journeyMaps = new Map(); // route rank -> { map, legs: [{ line, glow, marks, bounds }] }
async function drawJourneyMap(rank) {
  const route = lastData.routes.find((r) => r.rank === rank), el = $("map-" + rank);
  if (!route || !el || journeyMaps.has(rank)) return;
  journeyMaps.set(rank, null);
  try { await loadLeaflet(); } catch (err) { el.innerHTML = '<span class="live-err">' + esc(err.message) + '</span>'; journeyMaps.delete(rank); return; }
  el.innerHTML = "";
  const map = L.map(el, { scrollWheelZoom: false, zoomControl: false, attributionControl: true });
  L.control.zoom({ position: "topleft" }).addTo(map);
  addTiles(map);
  const coordsOf = (c) => lastData.coords[c];
  const legs = route.legs.map((leg, i) => {
    const color = LEG_COLORS[i % LEG_COLORS.length];
    const pts = leg.halts.map((h) => coordsOf(h.station)).filter(Boolean);
    const glow = L.polyline(pts, { color, weight: 12, opacity: 0, lineCap: "round" }).addTo(map);
    const line = L.polyline(pts, { color, weight: 4, opacity: .9, lineCap: "round", lineJoin: "round" }).addTo(map);
    line.on("click", () => goTicket(rank, i));
    const marks = leg.halts.slice(1, -1).map((h) => { const c = coordsOf(h.station); return c && L.circleMarker(c, { radius: 3, color, weight: 2, fillColor: "#fff", fillOpacity: 1 }).bindTooltip(esc(stations[h.station] || h.station) + (h.arr ? " · " + h.arr.time : "")).addTo(map); }).filter(Boolean);
    return { line, glow, marks, color, bounds: pts.length ? L.latLngBounds(pts) : null };
  });
  // Start, change and end pins with label cards.
  const pins = [];
  route.path.forEach((code, k) => {
    const c = coordsOf(code); if (!c) return;
    const last = k === route.path.length - 1, kind = k === 0 ? "start" : last ? "end" : "change";
    const stn = esc(stations[code] || code);
    const body = kind === "start" ? '<em>Start</em><b>' + stn + '</b><span>Departs ' + tClock(route.legs[0].dep) + '</span>'
      : kind === "end" ? '<em>End</em><b>' + stn + '</b><span>Arrives ' + tClock(route.legs[route.legs.length - 1].arr) + '</span>'
      : '<em>Change ' + k + '</em><b>' + stn + '</b><span>' + tClock(route.legs[k - 1].arr) + ' → ' + tClock(route.legs[k].dep) + ' · ' + esc(route.waits[k - 1].text) + ' wait</span>';
    const m = L.marker(c, { icon: stopPin(kind), zIndexOffset: 1000 + k })
      .bindTooltip(body, { permanent: true, direction: k % 2 ? "left" : "right", offset: [k % 2 ? -14 : 14, -24], className: "stop-tip " + kind, opacity: 1 }).addTo(map);
    m.on("mouseover", () => m.getTooltip().getElement()?.classList.add("peek"));
    m.on("mouseout", () => m.getTooltip().getElement()?.classList.remove("peek"));
    pins[k] = m;
  });
  journeyMaps.set(rank, { map, legs, pins });
  const all = legs.filter((l) => l.bounds).map((l) => l.bounds);
  if (all.length) map.fitBounds(all.reduce((a, b) => a.extend(b), L.latLngBounds(all[0].getSouthWest(), all[0].getNorthEast())), { padding: [30, 30] });
  setMapLeg(rank, currentTicket(rank), false);
  syncTrainMarker(rank);
}
function setMapLeg(rank, i, animate = true) {
  const jm = journeyMaps.get(rank); if (!jm) return;
  jm.legs.forEach((l, k) => {
    const on = k === i;
    l.line.setStyle({ weight: on ? 6 : 3, opacity: on ? 1 : .35, dashArray: on ? null : "6 8" });
    l.glow.setStyle({ opacity: on ? .18 : 0 });
    l.marks.forEach((m) => m.setStyle({ opacity: on ? 1 : .3, fillOpacity: on ? 1 : .3 }));
    if (on) l.line.bringToFront();
  });
  // Label only the two stations of the shown train; others on hover.
  (jm.pins || []).forEach((m, k) => { const el = m && m.getTooltip().getElement(); if (el) el.classList.toggle("dim", k !== i && k !== i + 1); if (m) m.setZIndexOffset(k === i || k === i + 1 ? 2000 : 1000); });
  const b = jm.legs[i] && jm.legs[i].bounds;
  if (b) jm.map._rmFit = () => jm.map.fitBounds(b, { padding: [50, 50], maxZoom: 10 });
  if (b) { if (animate) jm.map.flyToBounds(b, { padding: [50, 50], maxZoom: 10, duration: .8 }); else jm.map._rmFit(); }
}

// Ticket carousel: one train at a time, arrows, dots, keys and swipe.
const currentTicket = (rank) => Number(($("tickets-" + rank) || {}).dataset?.index || 0);
function goTicket(rank, i) {
  const box = $("tickets-" + rank); if (!box) return;
  const tickets = box.querySelectorAll(".ticket"), n = tickets.length;
  i = Math.max(0, Math.min(n - 1, i));
  box.dataset.index = i;
  box.querySelector(".tk-track").style.transform = "translateX(" + (-100 * i) + "%)";
  tickets.forEach((t, k) => { t.setAttribute("aria-hidden", k !== i); t.inert = k !== i; });
  box.querySelector(".tk-viewport").style.height = tickets[i].offsetHeight + "px";
  box.querySelector('[data-tk="-1"]').disabled = i === 0;
  box.querySelector('[data-tk="1"]').disabled = i === n - 1;
  box.querySelector(".tk-count b").textContent = i + 1;
  box.querySelectorAll(".tk-dot").forEach((d, k) => { d.classList.toggle("on", k === i); d.setAttribute("aria-current", k === i); });
  const legend = $("legend-" + rank);
  if (legend) legend.querySelectorAll("[data-leg]").forEach((b, k) => b.classList.toggle("on", k === i));
  setMapLeg(rank, i);
  syncTrainMarker(rank);
  const shown = tickets[i].querySelector('[data-panel="status"].active .status-box'); if (shown) loadStatus(shown);
  const cb = tickets[i].querySelector(".conn-box"); if (cb) loadConn(cb);
}
// The moving-train marker follows the ticket on show.
function syncTrainMarker(rank) {
  const jm = journeyMaps.get(rank); if (!jm) return;
  const box = $("tickets-" + rank).querySelectorAll(".ticket")[currentTicket(rank)]?.querySelector(".status-box");
  if (box && box._pos) placeTrain(jm.map, box._pos);
  else if (jm.map._trainMarker) { jm.map.removeLayer(jm.map._trainMarker); jm.map._trainMarker = null; }
}
function fitTicketHeight(rank) {
  const box = $("tickets-" + rank); if (!box) return;
  const t = box.querySelectorAll(".ticket")[currentTicket(rank)];
  if (t) box.querySelector(".tk-viewport").style.height = t.offsetHeight + "px";
  // The map beside the ticket grows with it: re-frame the shown train after the height animation.
  const jm = journeyMaps.get(rank);
  if (jm) { clearTimeout(jm._refit); jm._refit = setTimeout(() => { jm.map.invalidateSize({ pan: false }); jm.map._rmFit && jm.map._rmFit(); }, 400); }
}

function toggleMap(btn, legs, coordsOf) {
  const el = btn.closest(".route, .train-card").querySelector(".map");
  if (!el.hidden) { el.hidden = true; btn.textContent = "Show on map"; return; }
  btn.textContent = "Hide map"; drawMap(el, legs, coordsOf);
}

// Calendar file (.ics) with one event per train.
const icsText = (s) => String(s).replace(/[\;,]/g, (m) => "\\" + m).replace(/\n/g, "\\n");
function downloadIcs(route, data) {
  const stamp = (d) => d.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const at = (c) => { const [h, m] = c.time.split(":").map(Number); return stamp(new Date(Date.parse(data.date + "T00:00:00Z") + (c.dayOffset * 1440 + h * 60 + m - 330) * 60000)); }; // IST = UTC+5:30
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//RailMitra//Journey//EN"];
  route.legs.forEach((l, i) => lines.push("BEGIN:VEVENT", "UID:" + [data.from, data.to, data.date, route.rank, i].join("-") + "@railmitra", "DTSTAMP:" + stamp(new Date()),
    "DTSTART:" + at(l.dep), "DTEND:" + at(l.arr), "SUMMARY:" + icsText("Train " + l.trainNo + " " + l.trainName),
    "LOCATION:" + icsText((stations[l.from] || l.from) + " (" + l.from + ")"),
    "DESCRIPTION:" + icsText((stations[l.from] || l.from) + " to " + (stations[l.to] || l.to) + ". Planned with RailMitra. Check IRCTC or NTES before travelling."), "END:VEVENT"));
  lines.push("END:VCALENDAR");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" }));
  a.download = "railmitra-" + data.from + "-" + data.to + "-" + data.date + ".ics"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const WA_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 2.5a9.4 9.4 0 0 0-8.1 14.2L2.6 21.5l4.9-1.3A9.4 9.4 0 1 0 12 2.5Zm0 1.7a7.7 7.7 0 1 1-3.9 14.3l-.3-.2-2.9.8.8-2.8-.2-.3A7.7 7.7 0 0 1 12 4.2Zm-3.2 3.6c-.2 0-.5 0-.7.3-.3.3-1 .9-1 2.3s1 2.7 1.2 2.9c.1.2 2 3.1 4.9 4.3 2.4 1 2.9.8 3.4.7.5 0 1.7-.7 1.9-1.4.2-.7.2-1.3.2-1.4l-.6-.4-1.9-.9c-.3-.1-.4-.1-.6.1l-.9 1.1c-.2.2-.3.2-.6.1a6.3 6.3 0 0 1-3.1-2.7c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.5l-.9-2c-.2-.5-.4-.5-.6-.5h-.5Z"/></svg>';
const TRAIN_ICON = '<svg class="tk-train" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="13" rx="3"/><path d="M5 10h14M9 20l-2 2M15 20l2 2M8.5 13.5v.01M15.5 13.5v.01"/></svg>';
// Share and WhatsApp icon buttons for a journey (card and map).
const journeyIcons = (route) => '<button type="button" class="ic-btn ic-wa" data-wa-route="' + route.rank + '" title="Send on WhatsApp" aria-label="Send this journey on WhatsApp">' + WA_ICON + '</button>' +
  '<button type="button" class="ic-btn ic-share" data-share-route="' + route.rank + '" title="Share journey" aria-label="Share this journey">' + SHARE_ICON + '</button>';
const SHARE_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>';
function whatsappLink(route, data) {
  const lines = ["RailMitra journey: " + stations[data.from] + " → " + stations[data.to] + " (" + shortDate(data.date) + ")"];
  route.legs.forEach((l, i) => lines.push((i + 1) + ") " + l.trainNo + " " + l.trainName + ": " + (stations[l.from] || l.from) + " " + l.dep.time + (l.dep.dayOffset ? " (+" + l.dep.dayOffset + "d)" : "") + " → " + (stations[l.to] || l.to) + " " + l.arr.time + (l.arr.dayOffset ? " (+" + l.arr.dayOffset + "d)" : "")));
  lines.push("Total " + route.durationText + ", " + route.changes + " change" + (route.changes === 1 ? "" : "s") + ".");
  return "https://wa.me/?text=" + encodeURIComponent(lines.join("\n"));
}

// Best journey on each of the next few days.
let flexToken = 0;
async function loadFlex(data) {
  const token = ++flexToken, today = isoDate(new Date());
  let start = addDays(data.date, -3); if (start < today) start = today;
  const params = new URLSearchParams({ from: data.from, to: data.to, date: start, days: 7, maxChanges: $("maxChanges").value });
  try {
    const res = await fetch("/api/flex?" + params); const r = await res.json();
    if (!res.ok || token !== flexToken) return;
    const found = r.days.filter((d) => d.count);
    const best = found.length ? Math.min(...found.map((d) => d.durationMin)) : null;
    $("flex").innerHTML = '<p>Best journey by day</p><div class="flex-days">' + r.days.map((d) => {
      const dt = new Date(d.date + "T00:00:00Z");
      const label = dt.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" }) + ", " + shortDate(d.date);
      return '<button type="button" data-flex="' + d.date + '" class="' + (d.date === data.date ? 'active ' : '') + (d.count && d.durationMin === best ? 'best' : '') + '">' +
        '<span>' + label + '</span>' + (d.count ? '<b>' + esc(d.durationText) + '</b><small>' + (d.changes ? d.changes + ' chg' : 'Direct') + ' · from ₹' + d.fare + '</small>' : '<b>—</b><small>No route</small>') + '</button>';
    }).join("") + '</div>';
    $("flex").hidden = false;
  } catch { /* the strip is optional */ }
}
$("flex").addEventListener("click", (e) => {
  const b = e.target.closest("[data-flex]"); if (!b) return;
  $("date").value = b.dataset.flex; renderQuickDates(); $("search").requestSubmit();
});

$("results").addEventListener("click", (e) => {
  const ics = e.target.closest("[data-ics]"), shareR = e.target.closest("[data-share-route]");
  if (shareR && lastData) shareJourney(lastData.routes.find((r) => r.rank === Number(shareR.dataset.shareRoute)));
  const wa = e.target.closest("[data-wa-route]");
  if (wa && lastData) { const route = lastData.routes.find((r) => r.rank === Number(wa.dataset.waRoute)); window.open("https://wa.me/?text=" + encodeURIComponent(journeyText(route) + "\n" + searchUrl({ j: route.rank })), "_blank", "noopener"); }
  const box = e.target.closest(".tk-box, .map-pane");
  if (box) {
    const rank = Number((box.closest(".journey-split").querySelector(".tk-box")).dataset.rank);
    const step = e.target.closest("[data-tk]"), go = e.target.closest("[data-go], [data-leg]");
    if (step) goTicket(rank, currentTicket(rank) + Number(step.dataset.tk));
    else if (go) goTicket(rank, Number(go.dataset.go ?? go.dataset.leg));
  }
  if (ics && lastData) downloadIcs(lastData.routes.find((r) => r.rank === Number(ics.dataset.ics)), lastData);
});

const CHEVRON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const SORT_LABELS = { smart: "Smartest", duration: "Fastest", changes: "Fewest changes", arrival: "Earliest arrival", wait: "Least waiting", fare: "Cheapest", crowd: "Least crowded" };
// Sort tabs double as the summary: each shows the best value for its sort.
function setSortValues(routes) {
  const min = (f) => Math.min(...routes.map(f));
  const fewest = min((r) => r.changes), firstIn = routes.find((r) => r.arriveAbs === min((x) => x.arriveAbs));
  const values = routes.length ? {
    smart: routes[0].durationText + " · ₹" + routes[0].fareEstimate, duration: routes.find((r) => r.durationMin === min((x) => x.durationMin)).durationText,
    changes: fewest === 0 ? "Direct" : fewest + " change" + (fewest > 1 ? "s" : ""), arrival: firstIn.arrive.time + (firstIn.arrive.dayOffset ? " +" + firstIn.arrive.dayOffset + "d" : ""),
    wait: min((r) => r.waitMin) === 0 ? "No wait" : routes.find((r) => r.waitMin === min((x) => x.waitMin)).waitText, fare: "₹" + min((r) => r.fareEstimate),
    crowd: ["Low", "Moderate", "High", "Very high"][min((r) => r.crowdLevel)] + " crowd"
  } : {};
  document.querySelectorAll("[data-sort]").forEach((b) => { b.innerHTML = '<span>' + SORT_LABELS[b.dataset.sort] + '</span>' + (values[b.dataset.sort] ? '<small>' + esc(values[b.dataset.sort]) + '</small>' : ''); });
}

const runsText = (days) => CAL_ICON + (days.length === 7 ? 'Runs daily' : 'Runs ' + daysText(days));

// One train of a journey: header, times, then Fares / Coaches / Live seats tabs.
function legCard(leg, date, pre = "") {
  const tabs = [["status", "● Live"], ["fares", "Fares"], ["coaches", "Coaches"]];
  return '<div class="leg">' + pre + '<div class="leg-head"><span class="leg-no">' + esc(leg.trainNo) + '</span>' +
    '<div class="leg-title"><strong>' + esc(leg.trainName) + '</strong><small>' + esc(leg.trainType) + ' · ' + esc(leg.durationText) + (leg.km ? ' · about ' + leg.km + ' km' : '') + '</small></div>' + crowdPill(leg.crowd) + '</div>' +
    '<div class="leg-meta"><span class="' + (leg.days.length === 7 ? 'ok' : '') + '">' + runsText(leg.days) + '</span>' +
    (leg.coaches ? '<span class="' + (leg.coaches.pantry ? 'ok' : '') + '">' + (leg.coaches.pantry ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 2-3 5-3 8h3v10"/></svg>' + 'Pantry car' : 'No pantry car') + '</span>' : '') + '</div>' +
    '<div class="leg-times"><div class="stop"><span class="t">' + clock(leg.dep) + '</span><span class="s">' + name(leg.from) + '<small class="stn-board">' + esc(leg.from) + '</small></span></div>' + haltList(leg.halts) +
    '<div class="stop end-stop"><span class="t">' + clock(leg.arr) + '</span><span class="s">' + name(leg.to) + '<small class="stn-board">' + esc(leg.to) + '</small></span></div></div>' +
    '<div class="leg-tabs" role="tablist">' + tabs.map(([k, label], i) => '<button type="button" role="tab" data-tab="' + k + '" aria-selected="' + (i === 0) + '"' + (i === 0 ? ' class="active"' : '') + '>' + label + '</button>').join("") + '</div>' +
    '<div class="leg-panel active" data-panel="status">' + statusBox(leg.trainNo, leg.from, new Date(Date.parse(date + "T00:00:00+05:30") + mOf(leg.dep) * 60000).toISOString()) + '</div>' +
    '<div class="leg-panel" data-panel="fares">' + (leg.classes.some((c) => c.fare != null) ? '<div class="fare-list">' + fareRows(leg) + '</div>' : '') + '</div>' +
    '<div class="leg-panel" data-panel="coaches">' + coachStrip(leg) + '</div></div>';
}

function routeCard(route, data, n, isSaved) {
  const first = route.path[0], last = route.path[route.path.length - 1];
  // Proportional track: solid = riding, dashed = waiting at a change station.
  const track = route.legs.map((leg, i) => (i > 0 ? '<i class="seg wait" style="flex:' + route.waits[i - 1].minutes + '"></i>' : '') + '<i class="seg ride" style="flex:' + leg.durationMin + '"></i>').join("");
  const via = route.changes ? 'via ' + route.path.slice(1, -1).map(name).join(' · ') : 'Direct train';
  const tags = (route.recommended ? '<span class="tag best">Best match</span>' : '') + (route.changes ? '<span class="tag">' + route.changes + ' change' + (route.changes > 1 ? 's' : '') + '</span>' : '<span class="tag direct">Direct</span>');
  const trains = route.legs.map((leg) => '<span class="train-chip"><b>' + esc(leg.trainNo) + '</b><span>' + esc(leg.trainName) + '</span>' + (leg.days.length < 7 ? '<u>' + esc(daysText(leg.days)) + '</u>' : '') + '</span>').join('<i class="chip-sep" aria-hidden="true">→</i>');
  const worst = route.legs.reduce((a, l) => (l.crowd.level > a.crowd.level ? l : a), route.legs[0]).crowd;
  const legCount = route.legs.length, r = route.rank;
  const tickets = route.legs.map((leg, i) => {
    const color = LEG_COLORS[i % LEG_COLORS.length];
    // Boarding-pass stub: big station codes joined by a track with the train on it.
    const pre = '<div class="tk-head" style="--c:' + color + '">' +
      '<div class="tk-meta"><span class="tk-num">Train ' + (i + 1) + ' of ' + legCount + '</span>' + (i > 0 && route.waits[i - 1] ? '<em>after ' + esc(route.waits[i - 1].text) + ' wait</em>' : '') + '</div>' +
      '<div class="tk-pass"><div class="tk-end"><b>' + esc(leg.from) + '</b><span>' + name(leg.from) + '</span><i>' + clock(leg.dep) + '</i></div>' +
      '<div class="tk-line" aria-hidden="true"><span class="tk-rail"></span>' + TRAIN_ICON + '<small>' + esc(leg.durationText) + '</small></div>' +
      '<div class="tk-end to"><b>' + esc(leg.to) + '</b><span>' + name(leg.to) + '</span><i>' + clock(leg.arr) + '</i></div></div></div>';
    const conn = i > 0 ? connBox(route, i, data) : '';
    return '<section class="ticket" aria-roledescription="slide" aria-label="Train ' + (i + 1) + ' of ' + legCount + '"' + (i ? ' aria-hidden="true" inert' : '') + '>' + legCard(leg, data.date, pre + conn) + '</section>';
  }).join("");
  const legend = route.legs.map((leg, i) => '<button type="button" data-leg="' + i + '" class="' + (i ? '' : 'on') + '" style="--c:' + LEG_COLORS[i % LEG_COLORS.length] + '"><i></i><b>' + esc(leg.trainNo) + '</b> ' + esc(leg.from) + ' → ' + esc(leg.to) + '</button>').join("");
  const details = '<div class="journey-split">' +
    '<div class="tk-box" id="tickets-' + r + '" data-index="0" data-rank="' + r + '" aria-roledescription="carousel" aria-label="Trains in this journey">' +
      '<div class="tk-viewport"><div class="tk-track">' + tickets + '</div></div>' +
      '<div class="tk-nav"><button type="button" class="tk-arrow" data-tk="-1" aria-label="Previous train" disabled><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>' +
      '<div class="tk-mid"><span class="tk-count">Train <b>1</b> of ' + legCount + '</span><span class="tk-dots">' + route.legs.map((_, i) => '<button type="button" class="tk-dot' + (i ? '' : ' on') + '" data-go="' + i + '" aria-label="Train ' + (i + 1) + '" style="--c:' + LEG_COLORS[i % LEG_COLORS.length] + '"></button>').join("") + '</span></div>' +
      '<button type="button" class="tk-arrow" data-tk="1" aria-label="Next train"' + (legCount === 1 ? ' disabled' : '') + '><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button></div></div>' +
    '<div class="map-pane"><div class="jmap" id="map-' + r + '"><span class="live-hint">Loading map…</span></div>' +
      '<div class="map-tools">' + journeyIcons(route) + '<button type="button" class="ic-btn" data-ics="' + route.rank + '" title="Add to calendar" aria-label="Add to calendar">' + CAL_ICON + '</button></div>' +
      '<div class="map-legend" id="legend-' + r + '">' + legend + '</div></div></div>';
  return '<article class="route' + (route.recommended ? ' featured' : '') + '" style="animation-delay:' + n * 45 + 'ms"><div class="route-main"><div class="route-content">' +
    '<div class="route-top">' + tags + '<h3 class="rt-name">' + route.legs.map((l) => '<span><small>' + esc(l.trainNo) + '</small>' + esc(l.trainName) + (l.days.length < 7 ? '<em>' + esc(daysText(l.days)) + '</em>' : '') + '</span>').join('<i aria-hidden="true">→</i>') + '</h3><span class="card-icons">' + journeyIcons(route) + '<button class="save-route' + (isSaved ? ' saved' : '') + '" data-save="' + route.rank + '" title="Save journey" aria-label="Save journey" aria-pressed="' + isSaved + '">' + (isSaved ? '♥' : '♡') + '</button></span></div>' +
    '<div class="journey"><div class="end"><div class="time">' + clock(route.depart) + '</div><div class="code">' + esc(first) + '</div><div class="name">' + name(first) + '</div></div>' +
    '<div class="track-wrap"><div class="dur">' + esc(route.durationText) + '</div><div class="track">' + track + '</div><div class="via">' + via + '</div></div>' +
    '<div class="end arr"><div class="time">' + clock(route.arrive) + '</div><div class="code">' + esc(last) + '</div><div class="name">' + name(last) + '</div></div></div>' +
    '</div>' +
    '<div class="route-side"><b class="fare">₹' + route.fareEstimate + '</b><span>onwards</span>' + (route.changes ? '<span class="wait-sum">' + esc(route.waitText) + ' wait</span>' : '') + crowdPill(worst) + '</div></div>' +
    '<button type="button" class="details-toggle" data-details="' + route.rank + '" aria-expanded="false" aria-controls="details-' + route.rank + '"><span>Journey details</span>' + CHEVRON + '</button>' +
    '<div class="route-details" id="details-' + route.rank + '"><div class="details-inner"><div class="details-pad">' + details + '</div></div></div></article>';
}

function renderResults(data) {
  $("toolbar").hidden = false; $("results").classList.remove("busy");
  setSortValues(data.routes);
  if (!data.count) {
    $("eyebrowResult").textContent = "No matches"; $("status").textContent = "Try another date or route";
    $("results").innerHTML = '<div class="empty"><b>No suitable journey found</b>Remove the arrive-by time or allow more changes.</div>'; return;
  }
  $("eyebrowResult").textContent = data.count + ' journey' + (data.count > 1 ? 's' : '') + ' found';
  $("status").textContent = stations[data.from] + ' → ' + stations[data.to];
  const keys = saved().map((x) => x.key);
  journeyMaps.forEach((jm) => jm && jm.map.remove()); journeyMaps.clear();
  $("results").innerHTML = data.routes.map((route, n) => routeCard(route, data, n, keys.includes(data.from + '-' + data.to + '-' + data.date + '-' + route.rank))).join("") + crowdBoard(data.routes);
  if (pendingJourney) {
    const t = document.querySelector('[data-details="' + pendingJourney + '"]'); pendingJourney = null;
    if (t) setTimeout(() => { t.click(); t.closest(".route").scrollIntoView({ behavior: "smooth", block: "start" }); }, 400);
  }
}

// Card buttons: save, open details, switch a train's tab.
$("results").addEventListener("click", (e) => {
  const save = e.target.closest("[data-save]");
  if (save && lastData) {
    const on = saveRoute(lastData.routes.find((r) => r.rank === Number(save.dataset.save)));
    save.classList.toggle("saved", on); save.textContent = on ? "♥" : "♡"; save.setAttribute("aria-pressed", on);
    toast(on ? "Journey saved" : "Removed from saved"); return;
  }
  const toggle = e.target.closest("[data-details]");
  if (toggle) {
    const rank = Number(toggle.dataset.details);
    const open = $("details-" + rank).classList.toggle("open");
    toggle.setAttribute("aria-expanded", open); toggle.classList.toggle("open", open);
    toggle.querySelector("span").textContent = open ? "Hide details" : "Journey details";
    if (open) { const sb = $("tickets-" + rank)?.querySelector(".ticket:not([inert]) .status-box"); if (sb) loadStatus(sb); fitTicketHeight(rank); setTimeout(() => { drawJourneyMap(rank); const jm = journeyMaps.get(rank); if (jm) jm.map.invalidateSize(); }, 360); }
    return;
  }
  const tab = e.target.closest("[data-tab]");
  if (tab) {
    const leg = tab.closest(".leg");
    leg.querySelectorAll("[data-tab]").forEach((b) => { const on = b === tab; b.classList.toggle("active", on); b.setAttribute("aria-selected", on); });
    leg.querySelectorAll("[data-panel]").forEach((p) => p.classList.toggle("active", p.dataset.panel === tab.dataset.tab));
    if (tab.dataset.tab === "status") loadStatus(leg.querySelector(".status-box"));
    const tkBox = tab.closest(".tk-box"); if (tkBox) fitTicketHeight(Number(tkBox.dataset.rank));
  }
});

// ---- Find a train by number or name ----
function setMode(mode) {
  document.querySelectorAll("[data-mode]").forEach((b) => { const on = b.dataset.mode === mode; b.classList.toggle("active", on); b.setAttribute("aria-selected", on); });
  $("search").hidden = mode !== "journey"; $("trainForm").hidden = mode !== "train";
  $("toolbar").hidden = true; $("flex").hidden = true; $("shareBtn").hidden = true; $("results").innerHTML = "";
  $("eyebrowResult").textContent = "Ready when you are"; $("status").className = ""; document.body.classList.remove("searched");
  document.querySelector(".search-extras").hidden = mode === "train"; $("advanced").classList.remove("open");
  $("status").textContent = mode === "train" ? "Look up any train's full timetable" : "Find your perfect connection";
}
document.querySelectorAll("[data-mode]").forEach((b) => b.onclick = () => setMode(b.dataset.mode));

(function setupTrainInput() {
  const input = $("trainQ"), list = $("train-suggest");
  let items = [], timer = 0, token = 0;
  const close = () => { list.hidden = true; };
  const pick = (t) => { input.value = t.no + " · " + t.name; close(); $("trainForm").requestSubmit(); };
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = input.value.trim(); if (!q) return close();
      const my = ++token; const res = await fetch("/api/train-search?q=" + encodeURIComponent(q)); items = await res.json();
      if (my !== token) return;
      list.innerHTML = items.length
        ? items.map((t, i) => '<li role="option" data-i="' + i + '"><span>' + esc(t.no) + ' · ' + esc(t.name) + '</span><small>' + esc(t.from) + ' → ' + esc(t.to) + '</small></li>').join("")
        : '<li class="none">No train matches "' + esc(q) + '"</li>';
      list.hidden = false;
    }, 150);
  });
  input.addEventListener("blur", () => setTimeout(close, 120));
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  list.addEventListener("mousedown", (e) => { const li = e.target.closest("li[data-i]"); if (!li) return; e.preventDefault(); pick(items[Number(li.dataset.i)]); });
})();

$("trainForm").onsubmit = async (e) => {
  e.preventDefault();
  $("train-suggest").hidden = true;
  const text = $("trainQ").value.trim();
  if (!text) { $("status").textContent = "Enter a train number or name."; $("status").className = "error"; return; }
  let no = (text.match(/\b\d{5}\b/) || [])[0];
  $("eyebrowResult").textContent = "SEARCHING"; $("status").className = ""; $("status").textContent = "Looking up the train…";
  $("results").innerHTML = '<div class="skeleton"></div>';
  try {
    if (!no) { const hits = await (await fetch("/api/train-search?q=" + encodeURIComponent(text))).json(); if (!hits.length) throw new Error('No train matches "' + text + '"'); no = hits[0].no; }
    const res = await fetch("/api/train/" + encodeURIComponent(no)); const t = await res.json();
    if (!res.ok) throw new Error(t.error);
    renderTrain(t); showResults();
    $("shareBtn").hidden = false; lastTrain = t;
  } catch (err) { $("status").textContent = err.message; $("status").className = "error"; $("eyebrowResult").textContent = "ACTION REQUIRED"; $("results").innerHTML = ""; }
};

function renderTrain(t) {
  for (const s of t.stops) stations[s.station] ||= s.name;
  const first = t.stops[0], last = t.stops[t.stops.length - 1];
  $("eyebrowResult").textContent = "Train timetable";
  $("status").textContent = t.no + " · " + t.name;
  const dur = Math.floor(t.durationMin / 60) + "h " + String(t.durationMin % 60).padStart(2, "0") + "m";
  const rows = t.stops.map((s, i) => '<tr><td>' + (i + 1) + '</td><td><b>' + esc(s.name) + '</b> <small>' + esc(s.station) + '</small></td><td class="t">' + (s.arr ? clock(s.arr) : '<span class="muted">Starts</span>') + '</td><td class="t">' + (s.dep ? clock(s.dep) : '<span class="muted">Ends</span>') + '</td><td>' + (s.haltMin != null ? s.haltMin + ' min' : '') + '</td><td>Day ' + (((s.dep || s.arr).dayOffset) + 1) + '</td></tr>').join("");
  $("results").innerHTML = '<article class="train-card"><div class="train-top"><div><div class="route-top"><span class="tag best">' + esc(t.no) + '</span><span class="tag">' + esc(t.trainType) + '</span>' + crowdPill(t.crowd) + '</div>' +
    '<h3>' + esc(first.name) + ' → ' + esc(last.name) + '</h3><p class="muted">' + t.stops.length + ' stops · ' + dur + ' end to end · departs ' + clock(first.dep) + ', arrives ' + clock(last.arr) + '</p></div></div>' +
    statusBox(t.no) + dayChips(t.days, 'Runs from ' + esc(first.name)) + '<div class="leg-info">' + classChips(t) + '</div>' + classTable(t, 'Fare by class, ' + first.name + ' → ' + last.name) + coachStrip(t) +
    '<div class="route-actions"><button type="button" class="live-btn" data-train-map>Show on map</button></div><div class="map" hidden></div>' +
    '<div class="tt-wrap"><table class="tt"><thead><tr><th>#</th><th>Station</th><th>Arrives</th><th>Departs</th><th>Halt</th><th>Day</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
    '<p class="est-note">Day 1 is the day the train leaves ' + esc(first.name) + '.</p></article>';
  const btn = $("results").querySelector("[data-train-map]");
  const coord = Object.fromEntries(t.stops.map((s) => [s.station, s.coords]));
  btn.onclick = () => toggleMap(btn, [{ label: t.no + " " + t.name, halts: t.stops }], (c) => coord[c]);
  loadStatus($("results").querySelector(".status-box"));
}

// ---- Sharing: one sheet for a search, a journey or a train ----
let lastTrain = null;
const searchUrl = (extra = {}) => location.origin + location.pathname + "?" + new URLSearchParams({ from: lastData.from, to: lastData.to, date: lastData.date, sortBy: $("sortBy").value, maxChanges: $("maxChanges").value, ...extra });
const legLine = (l) => l.trainNo + " " + l.trainName + ": " + (stations[l.from] || l.from) + " " + l.dep.time + (l.dep.dayOffset ? " (+" + l.dep.dayOffset + "d)" : "") + " → " + (stations[l.to] || l.to) + " " + l.arr.time + (l.arr.dayOffset ? " (+" + l.arr.dayOffset + "d)" : "");
function shareSearch() {
  const best = lastData.routes[0];
  openShare({ kind: "Share search", title: stations[lastData.from] + " → " + stations[lastData.to],
    text: "Trains from " + stations[lastData.from] + " to " + stations[lastData.to] + " on " + shortDate(lastData.date) + ": " + lastData.count + " journeys" + (best ? ", fastest " + best.durationText + ", from ₹" + Math.min(...lastData.routes.map((r) => r.fareEstimate)) : "") + ".",
    url: searchUrl() });
}
const journeyText = (route) => ["RailMitra journey, " + route.durationText + ", " + (route.changes ? route.changes + " change" + (route.changes > 1 ? "s" : "") : "direct") + ", from ₹" + route.fareEstimate + ":", ...route.legs.map((l, i) => (i + 1) + ") " + legLine(l))].join("\n");
function shareJourney(route) {
  openShare({ kind: "Share journey", title: stations[lastData.from] + " → " + stations[lastData.to] + " · " + shortDate(lastData.date), text: journeyText(route), url: searchUrl({ j: route.rank }) });
}
function shareTrain(t) {
  const first = t.stops[0], last = t.stops[t.stops.length - 1];
  openShare({ kind: "Share train", title: t.no + " " + t.name, text: t.no + " " + t.name + ": " + first.name + " → " + last.name + ". Timetable, fares and coaches:", url: location.origin + location.pathname + "?train=" + t.no });
}
const SHARE_APPS = [
  ["WhatsApp", "#25d366", (t, u) => "https://wa.me/?text=" + encodeURIComponent(t + "\n" + u)],
  ["Telegram", "#229ed9", (t, u) => "https://t.me/share/url?url=" + encodeURIComponent(u) + "&text=" + encodeURIComponent(t)],
  ["X", "#0f1419", (t, u) => "https://x.com/intent/post?text=" + encodeURIComponent(t) + "&url=" + encodeURIComponent(u)],
  ["Email", "#6366f1", (t, u, title) => "mailto:?subject=" + encodeURIComponent("RailMitra: " + title) + "&body=" + encodeURIComponent(t + "\n\n" + u)],
  ["SMS", "#0ea5e9", (t, u) => "sms:?&body=" + encodeURIComponent(t + " " + u)]
];
let shareData = null, shareReturn = null;
function openShare(d) {
  shareData = d; shareReturn = document.activeElement;
  $("shareKind").textContent = d.kind; $("shareTitle").textContent = d.title; $("shareSum").textContent = d.text;
  $("shareUrl").value = d.url; $("shareCopy").textContent = "Copy"; $("shareCopy").classList.remove("done");
  $("shareApps").innerHTML = SHARE_APPS.map(([n, c, f]) => '<a class="share-app" target="_blank" rel="noopener" href="' + esc(f(d.text, d.url, d.title)) + '" style="--c:' + c + '"><i>' + n[0] + '</i>' + n + '</a>').join("") +
    (navigator.share ? '<button type="button" class="share-app" data-native style="--c:#64748b"><i>⋯</i>More</button>' : '');
  $("shareSheet").hidden = false; document.body.classList.add("sheet-open");
  $("shareCopy").focus();
  drawQr(d.url);
}
function closeShare() { $("shareSheet").hidden = true; document.body.classList.remove("sheet-open"); if (shareReturn) shareReturn.focus(); }
function drawQr(url) {
  const box = $("shareQr"); box.innerHTML = "";
  const draw = () => { const q = qrcode(0, "M"); q.addData(url); q.make(); box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); };
  if (window.qrcode) return draw();
  const js = document.createElement("script"); js.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js";
  js.onload = draw; js.onerror = () => box.closest(".share-qr").remove(); document.head.append(js);
}
$("shareSheet").addEventListener("click", async (e) => {
  if (e.target.closest("[data-share-close]")) return closeShare();
  if (e.target.closest("[data-native]")) { try { await navigator.share({ title: "RailMitra", text: shareData.text, url: shareData.url }); } catch { /* closed */ } }
});
$("shareCopy").onclick = async () => {
  try { await navigator.clipboard.writeText(shareData.url); } catch { $("shareUrl").select(); document.execCommand("copy"); }
  $("shareCopy").textContent = "Copied ✓"; $("shareCopy").classList.add("done"); toast("Link copied");
};
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("shareSheet").hidden) closeShare(); });
$("shareBtn").onclick = () => { if (!$("trainForm").hidden && lastTrain) shareTrain(lastTrain); else if (lastData) shareSearch(); };
// Opening a shared link (?from=&to=&date= or ?train=) runs that search.
let pendingJourney = null;
function openSharedLink() {
  const q = new URLSearchParams(location.search);
  if (q.get("train")) { setMode("train"); $("trainQ").value = q.get("train"); $("trainForm").requestSubmit(); }
  else if (q.get("mode") === "train") { setMode("train"); $("trainQ").focus(); }
  else if (q.get("from") && q.get("to") && stations[q.get("from")] && stations[q.get("to")]) {
    $("from").value = stationLabel(q.get("from")); $("to").value = stationLabel(q.get("to"));
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.get("date") || "")) $("date").value = q.get("date");
    if (q.get("sortBy")) { $("sortBy").value = q.get("sortBy"); setSortTab(); }
    if (["0", "1", "2"].includes(q.get("maxChanges"))) $("maxChanges").value = q.get("maxChanges");
    pendingJourney = Number(q.get("j")) || null;
    renderQuickDates(); $("search").requestSubmit();
  }
  if (q.toString()) history.replaceState(null, "", location.pathname); // a refresh starts clean
}

init().then(openSharedLink);

// Keys and swipe for the ticket carousel.
$("results").addEventListener("keydown", (e) => {
  const box = e.target.closest(".tk-box"); if (!box || !["ArrowLeft", "ArrowRight"].includes(e.key) || e.target.closest("select")) return;
  e.preventDefault(); goTicket(Number(box.dataset.rank), currentTicket(Number(box.dataset.rank)) + (e.key === "ArrowRight" ? 1 : -1));
});
let swipeX = null;
$("results").addEventListener("touchstart", (e) => { if (e.target.closest(".tk-viewport")) swipeX = e.touches[0].clientX; }, { passive: true });
$("results").addEventListener("touchend", (e) => {
  const box = e.target.closest(".tk-box"); if (swipeX === null || !box) return;
  const dx = e.changedTouches[0].clientX - swipeX; swipeX = null;
  if (Math.abs(dx) > 50) goTicket(Number(box.dataset.rank), currentTicket(Number(box.dataset.rank)) + (dx < 0 ? 1 : -1));
}, { passive: true });
window.addEventListener("resize", () => document.querySelectorAll(".route-details.open .tk-box").forEach((b) => fitTicketHeight(Number(b.dataset.rank))));

// ---- Home page: real numbers for popular routes and the departures board ----
const fmtMins = (m) => Math.floor(m / 60) + "h " + String(m % 60).padStart(2, "0") + "m";
async function fillRouteTiles() {
  const date = isoDate(new Date(Date.now() + 864e5));
  await Promise.all([...document.querySelectorAll(".tile[data-route]")].map(async (tile) => {
    const [from, to] = tile.dataset.route.split("-"), facts = tile.querySelector(".tile-facts");
    try {
      const r = await (await fetch("/api/search?" + new URLSearchParams({ from, to, date, maxChanges: 0, sortBy: "duration" }))).json();
      if (!r.count) { facts.innerHTML = '<span>Connections only</span>'; return; }
      const fastest = r.routes[0].durationText, fare = Math.min(...r.routes.map((x) => x.fareEstimate));
      facts.innerHTML = '<span><small>Direct</small><b>' + r.count + '</b></span><span><small>Fastest</small><b>' + esc(fastest) + '</b></span><span><small>From</small><b>₹' + fare + '</b></span>';
    } catch { facts.innerHTML = ""; }
  }));
}
// Times on the board in split-flap cells.
const flap = (time) => '<span class="flap" aria-label="' + time + '">' + [...time].map((ch) => ch === ":" ? '<b>:</b>' : '<i>' + ch + '</i>').join("") + '</span>';
function tickBoardClock() {
  const el = $("boardClock"); if (!el) return;
  el.textContent = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}
setInterval(tickBoardClock, 1000); tickBoardClock();
const BOARD_TRAINS = ["22436", "12952", "12002", "12213", "22691", "12004"];
async function fillBoard() {
  const rows = await Promise.all(BOARD_TRAINS.map((no) => fetch("/api/train/" + no).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
  $("boardRows").innerHTML = rows.filter(Boolean).map((t) => {
    const a = t.stops[0], b = t.stops[t.stops.length - 1];
    return '<a class="board-row" role="row" href="./?train=' + esc(t.no) + '"><span role="cell" class="b-no">' + esc(t.no) + '</span><span role="cell" class="b-name">' + esc(t.name) + '<small>' + esc(t.trainType) + '</small></span>' +
      '<span role="cell" class="b-stn">' + esc(a.name) + '</span><span role="cell" class="b-stn">' + esc(b.name) + '</span><span role="cell" class="b-time">' + flap(a.dep.time) + '</span><span role="cell" class="b-dur">' + fmtMins(t.durationMin) + '</span>' +
      '<span role="cell" class="b-runs">' + (t.days.length === 7 ? '<em class="daily">Daily</em>' : esc(daysText(t.days))) + '</span><span class="b-go" aria-hidden="true">→</span></a>';
  }).join("");
}
// Load once the sections are near the screen.
(function () {
  const run = { popularTitle: fillRouteTiles, boardTitle: fillBoard };
  const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { io.unobserve(e.target); run[e.target.id](); } }), { rootMargin: "300px" });
  Object.keys(run).forEach((id) => $(id) && io.observe($(id)));
})();

// ---- Running status: where the train is now ----
// Live data from RailRadar when a key is set; otherwise (or if it fails) the
// position the timetable gives. One card, shown first.
const TRAIN_PIN = () => L.divIcon({ className: "", iconSize: [40, 40], iconAnchor: [20, 20], html: '<span class="live-train"><i></i>' + TRAIN_ICON + '</span>' });
const statusBox = (no, from, plannedIso) => '<div class="status-box" data-train="' + esc(no) + '"' + (from ? ' data-from="' + esc(from) + '" data-planned="' + esc(plannedIso) + '"' : '') + '><div class="lv-skel"><i></i><i></i><i></i></div></div>';
const minsText = (m) => (m >= 60 ? Math.floor(m / 60) + "h " : "") + (m % 60) + "m";
const istDay = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
const hm = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }) : "–");
const REFRESH = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/></svg>';
function placeTrain(map, pos) {
  if (!map || !pos || pos.lat == null) return;
  if (map._trainMarker) map.removeLayer(map._trainMarker);
  map._trainMarker = L.marker([pos.lat, pos.lng], { icon: TRAIN_PIN(), zIndexOffset: 3000 })
    .bindTooltip(pos.label, { direction: "top", offset: [0, -18], className: "stop-tip live" }).addTo(map);
}
function mapFor(box) {
  const tk = box.closest(".tk-box");
  if (tk) { const jm = journeyMaps.get(Number(tk.dataset.rank)); return jm && jm.map; }
  const el = box.closest(".train-card")?.querySelector(".map"); return el && el._lmap;
}
const refit = (box) => { const tk = box.closest(".tk-box"); if (tk) fitTicketHeight(Number(tk.dataset.rank)); };

// Live card pieces: top summary, station-to-station strip, route chart, footer.
const delayChip = (m) => (m == null ? '' : m <= 0 ? '<span class="lv2-chip ok">On time</span>' : '<span class="lv2-chip ' + (m > 30 ? 'bad' : m > 5 ? 'mid' : 'ok') + '">+' + minsText(m) + '</span>');
// Next station and destination with the distance left, shown beside the headline.
function lv2Dist(next, nextKm, dest, destKm) {
  const km = (k) => (k == null ? '' : '<b>' + (k < 10 ? k.toFixed(1) : Math.round(k)) + ' km</b>');
  return '<div class="lv2-dist">' +
    (next ? '<span class="lv2-d next"><small>Next station</small><em>' + esc(next) + '</em>' + km(nextKm) + '</span>' : '') +
    (dest ? '<span class="lv2-d dest"><small>Destination</small><em>' + esc(dest) + '</em>' + km(destKm) + '</span>' : '') + '</div>';
}
// Journey stats in the middle of the summary: distance covered, speed, arrival.
function lv2Stats(coveredKm, totalKm, speed, arriveTime, arriveNote) {
  const pct = coveredKm != null && totalKm ? Math.max(0, Math.min(100, Math.round(coveredKm / totalKm * 100))) : null;
  return '<div class="lv2-stats">' +
    (pct != null ? '<div class="lv2-stat wide"><small>Journey covered</small><b>' + Math.round(coveredKm) + ' <span>/ ' + Math.round(totalKm) + ' km</span></b><div class="lv2-mini"><i style="width:' + pct + '%"></i></div><em>' + pct + '% done</em></div>' : '') +
    '<div class="lv2-stat"><small>Speed</small><b>' + (speed ? Math.round(speed) + ' <span>km/h</span>' : '–') + '</b><em>' + (speed ? 'right now' : 'not reported') + '</em></div>' +
    (arriveTime ? '<div class="lv2-stat"><small>Reaches destination</small><b>' + arriveTime + '</b><em>' + arriveNote + '</em></div>' : '') + '</div>';
}
function lv2Top(tag, title, sub, eta, dist, stats) {
  return '<div class="lv2-top"><div class="lv2-status"><span class="lv2-tag"><i></i>' + tag + '</span><div class="lv2-headline"><h4>' + title + '</h4>' + (dist || '') + '</div>' + (sub ? '<p>' + sub + '</p>' : '') + '</div>' + (stats || '') +
    (eta ? '<div class="lv2-eta"><small>Next stop</small><b>' + esc(eta.name) + '</b><span class="lv2-clock">' + eta.time + '</span><em>' + eta.note + '</em></div>' : '') + '</div>';
}
function lv2Track(fromCode, toCode, progress) {
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  return '<div class="lv2-track"><span class="stn-board">' + esc(fromCode) + '</span><div class="lv2-bar"><i style="width:' + pct + '%"></i><span style="left:' + pct + '%">' + TRAIN_ICON + '</span></div><span class="stn-board">' + esc(toCode) + '</span></div>';
}
// Whole-journey strip: every halt, departed ones filled, the train between
// the last stop it left and the next one.
function lv2Route(stops, lastIdx, progress, atStation) {
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  const nodes = stops.map((x, i) => {
    const state = i < lastIdx || (i === lastIdx && !atStation) ? "done" : i === lastIdx && atStation ? "here" : i === lastIdx + 1 ? "next" : "up";
    const seg = i < stops.length - 1 ? '<span class="lr-seg ' + (i < lastIdx ? 'done' : i === lastIdx && !atStation ? 'now' : '') + '"' + (i === lastIdx && !atStation ? ' style="--p:' + pct + '%"' : '') + '>' +
      (i === lastIdx && !atStation ? '<em class="lr-train" style="left:' + pct + '%">' + TRAIN_ICON + '</em>' : '') + '</span>' : '';
    return '<li class="lr-stop ' + state + '"' + (state === "next" || state === "here" ? ' data-focus' : '') + '><span class="lr-dot">' + (state === "here" ? TRAIN_ICON : '') + '</span><b>' + esc(x.code) + '</b><small>' + esc(x.time || '') + '</small></li>' + (seg ? '<li class="lr-gap">' + seg + '</li>' : '');
  }).join("");
  return '<div class="lr-wrap"><ol class="lr">' + nodes + '</ol></div>';
}
// Scroll the strip so the train is in view.
function focusRoute(box) {
  const wrap = box.querySelector(".lr-wrap"), f = box.querySelector("[data-focus]");
  if (wrap && f) wrap.scrollLeft = Math.max(0, f.offsetLeft - wrap.clientWidth / 2);
}
const lv2Foot = (text, refresh) => '<div class="lv2-foot"><span>' + text + '</span>' + (refresh ? '<button type="button" class="lv2-refresh" data-live-status>' + REFRESH + 'Refresh</button>' : '') + '</div>';

async function loadStatus(box, force) {
  if (!box || (box.dataset.loaded && !force)) return;
  box.dataset.loaded = "1";
  const no = box.dataset.train;
  let p = null;
  try { p = await (await fetch("/api/position/" + encodeURIComponent(no))).json(); } catch { /* shown below */ }
  const run = p && p.runs && p.runs[0];
  if (liveCfg.status && (run || !p)) { if (await renderLive(box)) return; }
  renderSched(box, p);
}

function renderSched(box, p) {
  const run = p && p.runs && p.runs[0];
  if (!p) { box.innerHTML = '<span class="live-err">Could not load the running status.</span>'; delete box.dataset.loaded; return refit(box); }
  if (!run) {
    box.innerHTML = '<div class="lv2 off">' + lv2Top("Not running", "Not running now", p.next ? 'Next departure ' + istDay(p.next.date) + ' at ' + esc(p.next.time) + ' from ' + esc(p.next.station.name) : '', null) +
      lv2Foot("IST " + esc(p.now.time), false) + '</div>';
    return refit(box);
  }
  const at = run.state === "at";
  const eta = at ? { name: run.at.name, time: esc(run.at.dep.time), note: "departs" } : { name: run.to.name, time: esc(run.to.arr.time), note: "in " + minsText(run.minutesToNext) };
  const rt = p.route || [], nx = at ? rt[run.index + 1] : rt[run.index + 1], dst = rt[rt.length - 1];
  const left = (x) => (x && x.km != null && run.km != null ? Math.max(0, x.km - run.km) : null);
  const dist = lv2Dist(nx && nx.name, left(nx), dst && dst.name, left(dst));
  const stats = lv2Stats(run.km, dst && dst.km, null, dst ? esc(dst.arr || "") : null, "as per timetable");
  box.innerHTML = '<div class="lv2 sched">' + lv2Top("Timetable", at ? "At " + esc(run.at.name) : "On the move", at ? "Scheduled halt" : "Left " + esc(run.from.name) + " at " + esc(run.from.dep.time), eta, dist, stats) +
    (p.route ? lv2Route(p.route.map((x) => ({ code: x.code, time: x.dep || x.arr })), run.index, run.progress || 0, at) : (at ? '' : lv2Track(run.from.code, run.to.code, run.progress))) +
    lv2Foot((liveCfg.status ? "Live data unavailable · " : "") + "Position as per timetable · IST " + esc(p.now.time), false) + '</div>';
  focusRoute(box);
  box._pos = { lat: run.lat, lng: run.lng, label: "<em>Timetable</em><b>" + (at ? esc(run.at.name) : esc(run.from.code) + " → " + esc(run.to.code)) + "</b>" };
  placeTrain(mapFor(box), box._pos);
  refit(box);
}

async function renderLive(box) {
  let r;
  try {
    const res = await fetch("/api/live/" + encodeURIComponent(box.dataset.train)); r = await res.json();
    if (!res.ok) throw new Error(r.error);
  } catch (err) { box.dataset.liveErr = err.message; return false; }
  const late = r.delayMinutes, tone = late == null ? "mid" : late <= 5 ? "ok" : late <= 30 ? "mid" : "bad";
  const title = late == null ? "Running" : late <= 0 ? "On time" : minsText(late) + " late";
  const done = r.stops.filter((x) => x.status === "departed"), ahead = r.stops.filter((x) => x.status !== "departed");
  const last = done[done.length - 1], next = ahead[0];
  const t = (x) => Date.parse(x);
  let sub = last && next ? "Between <b>" + esc(last.name) + "</b> and <b>" + esc(next.name) + "</b>" : r.current ? "Near " + esc(r.current.name) : "";
  if (r.current && last && next) sub += " · near " + esc(r.current.name);
  if (r.current && r.current.speedKmh) sub += " · " + Math.round(r.current.speedKmh) + " km/h";
  let eta = null, track = "", progress = 0;
  if (next) {
    const reach = t(next.actualArrival || next.actualDeparture || next.scheduledArrival), mins = reach ? Math.max(0, Math.round((reach - Date.now()) / 60000)) : null;
    eta = { name: next.name, time: hm(next.actualArrival || next.actualDeparture), note: (mins != null ? "in " + minsText(mins) : "expected") + (next.platform ? " · PF " + esc(next.platform) : "") };
    const left = last && t(last.actualDeparture);
    progress = left && reach ? (Date.now() - left) / (reach - left) : 0;
  }
  const lastIdx = last ? r.stops.indexOf(last) : 0;
  track = lv2Route(r.stops.map((x) => ({ code: x.code, time: hm(x.status === "departed" ? x.actualDeparture : (x.actualArrival || x.actualDeparture)) })), lastIdx, progress, !last);
  if (!next) { sub = "Reached " + esc(last ? last.name : "the destination"); }
  const hereKm = r.current && r.current.kmFromOrigin != null ? r.current.kmFromOrigin : (last && last.km != null ? last.km : null);
  let rows = [...(last ? [last] : []), ...ahead.slice(0, 6)].map((x) => {
    const state = x.status === "departed" ? "done" : x === next ? "next" : "up";
    const sch = hm(x.scheduledArrival || x.scheduledDeparture), exp = hm(state === "done" ? x.actualDeparture : (x.actualArrival || x.actualDeparture));
    return '<li class="' + state + '"><span class="lv2-time"><b>' + exp + '</b>' + (sch !== exp ? '<s>' + sch + '</s>' : '') + '</span><i></i>' +
      '<span class="lv2-stn"><b>' + esc(x.name) + '</b><small>' + esc(x.code) + (x.platform ? ' · PF ' + esc(x.platform) : '') + (state === "done" ? ' · departed' : state === "next" ? ' · next stop' : '') + '</small></span>' +
      '<span class="lv2-km">' + (state !== "done" && x.km != null && hereKm != null ? Math.round(Math.max(0, x.km - hereKm)) + ' km' : '') + '</span>' + delayChip(x.delay) + '</li>';
  }).join("");
  const dest = r.stops[r.stops.length - 1];
  let here = r.current && r.current.kmFromOrigin != null ? r.current.kmFromOrigin : null;
  if (here == null && last && last.km != null) here = next && next.km != null ? last.km + (next.km - last.km) * Math.max(0, Math.min(1, progress)) : last.km;
  const away = (x) => (x && x.km != null && here != null ? Math.max(0, x.km - here) : null);
  const dist = lv2Dist(next && next.name, away(next), dest && dest !== next ? dest.name : (dest && dest.name), away(dest));
  const arrLate = dest && dest.delay;
  const stats = lv2Stats(here, dest && dest.km, r.current && r.current.speedKmh, dest ? hm(dest.actualArrival || dest.scheduledArrival) : null,
    dest ? esc(dest.code) + (arrLate > 0 ? ' · ' + minsText(arrLate) + ' late' : ' · on time') : '');
  // On a ticket, say so when this live run is not the one the traveller will board.
  let otherRun = "";
  if (box.dataset.from && box.dataset.planned) {
    const st = r.stops.find((x) => x.code === box.dataset.from), sch = st && Date.parse(st.scheduledDeparture || st.scheduledArrival);
    if (!sch || Math.abs(sch - Date.parse(box.dataset.planned)) > 5 * 60000)
      otherRun = '<div class="lv2-other">Showing the train\'s current run' + (r.startDate ? ' (started ' + istDay(r.startDate) + ')' : '') + '. Your train on <b>' + istDay(box.dataset.planned.slice(0, 10)) + '</b> has not started yet.</div>';
  }
  // Put the engine in the station list between the stop it left and the next one.
  if (rows && last && next) {
    const toNext = next.km != null && hereKm != null ? Math.round(Math.max(0, next.km - hereKm)) : null;
    const arrived = toNext === 0 || (next.actualArrival && Date.parse(next.actualArrival) <= Date.now());
    const where = arrived ? 'At ' + esc(next.name) : (r.current ? 'Near ' + esc(r.current.name) + ' · ' : '') + (toNext != null ? toNext + ' km to ' + esc(next.name) : 'On the way to ' + esc(next.name));
    const engine = '<li class="here"><span class="lv2-time"><b>' + hm(new Date().toISOString()) + '</b></span><i>' + TRAIN_ICON + '</i>' +
      '<span class="lv2-stn"><small>' + where + '</small></span><span class="lv2-km"></span><span></span></li>';
    rows = rows.replace('<li class="next">', engine + '<li class="next">');
  }
  box.innerHTML = '<div class="lv2 ' + tone + '">' + otherRun + lv2Top("Live", title, sub, eta, dist, stats) + track +
    (rows ? '<ol class="lv2-route">' + rows + '</ol>' : '') +
    lv2Foot((r.updatedAt ? "Updated " + hm(r.updatedAt) + " IST" : "Live") + " · RailRadar", true) + '</div>';
  focusRoute(box);
  if (r.position) {
    box._pos = { lat: r.position.lat, lng: r.position.lng, label: "<em>Live · " + esc(title) + "</em><b>" + (r.current ? esc(r.current.name) : last ? esc(last.name) : "") + "</b>" + (next ? "<span>Next: " + esc(next.name) + " " + hm(next.actualArrival) + "</span>" : "") };
    placeTrain(mapFor(box), box._pos);
  }
  refit(box);
  return true;
}
$("results").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-live-status]"); if (!b) return;
  const box = b.closest(".status-box"); b.classList.add("spin"); b.disabled = true;
  if (!(await renderLive(box))) { b.classList.remove("spin"); b.disabled = false; toast(box.dataset.liveErr || "Live status failed"); }
});

// ---- Connection check: will the earlier train arrive in time for this one? ----
// Buffer from the timetable; with live data for the earlier train, its expected
// arrival at the change station; and backup trains when the connection is at risk.
const mOf = (c) => { const [h, m] = c.time.split(":").map(Number); return c.dayOffset * 1440 + h * 60 + m; };
const clockOf = (abs) => { const d = Math.floor(abs / 1440), m = abs - d * 1440; return { time: String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"), dayOffset: d }; };
function connBox(route, i, data) {
  const prev = route.legs[i - 1], leg = route.legs[i], buffer = mOf(leg.dep) - mOf(prev.arr);
  return '<div class="conn-box" data-rank="' + route.rank + '" data-i="' + i + '" data-date="' + data.date + '" data-to="' + esc(data.to) + '">' +
    '<div class="conn-row"><span class="conn-state wait"><i></i>Connection check</span><b>' + minsText(buffer) + ' to change</b></div>' +
    '<p class="conn-text">' + esc(prev.trainNo) + ' reaches ' + name(leg.from) + ' at ' + clock(prev.arr) + ', ' + esc(leg.trainNo) + ' leaves at ' + clock(leg.dep) +
    '. If ' + esc(prev.trainNo) + ' runs more than <b>' + minsText(Math.max(0, buffer - 10)) + '</b> late, this connection is at risk.</p>' +
    '<div class="conn-actions"><button type="button" class="conn-btn" data-backup>Backup trains if I miss it</button></div><div class="conn-out"></div></div>';
}
async function loadConn(box) {
  if (box.dataset.loaded) return; box.dataset.loaded = "1";
  if (!liveCfg.status || !lastData) return;
  const route = lastData.routes.find((r) => r.rank === Number(box.dataset.rank)), i = Number(box.dataset.i);
  const prev = route.legs[i - 1], leg = route.legs[i];
  // Live data only applies if the earlier train's current run is the one in this journey.
  let r; try { const res = await fetch("/api/live/" + encodeURIComponent(prev.trainNo)); if (!res.ok) return; r = await res.json(); } catch { return; }
  if (!r.stops.some((x) => x.status === "departed")) return; // run not started yet: nothing live to say
  const stop = r.stops.find((x) => x.code === leg.from); if (!stop || !stop.scheduledArrival) return;
  const sched = new Date(stop.scheduledArrival), planned = new Date(Date.parse(box.dataset.date + "T00:00:00+05:30") + mOf(prev.arr) * 60000);
  if (Math.abs(sched - planned) > 5 * 60000) return; // a different run of this train
  const expected = stop.actualArrival ? new Date(stop.actualArrival) : sched;
  const expAbs = mOf(prev.arr) + Math.round((expected - sched) / 60000);
  const spare = mOf(leg.dep) - expAbs, late = Math.round((expected - sched) / 60000);
  const state = spare >= 20 ? "ok" : spare >= 5 ? "tight" : "miss";
  const label = { ok: "Connection safe", tight: "Connection tight", miss: "Connection likely missed" }[state];
  box.className = "conn-box " + state;
  box.querySelector(".conn-row").innerHTML = '<span class="conn-state ' + state + '"><i></i>' + label + '</span><b>' + (spare >= 0 ? minsText(spare) + ' spare' : minsText(-spare) + ' short') + '</b>';
  box.querySelector(".conn-text").innerHTML = '<span class="conn-live">LIVE</span> ' + esc(prev.trainNo) + ' is ' + (late > 0 ? '<b>' + minsText(late) + ' late</b>' : '<b>on time</b>') +
    ' and should reach ' + name(leg.from) + ' at <b>' + clock(clockOf(expAbs)) + '</b>. ' + esc(leg.trainNo) + ' leaves at ' + clock(leg.dep) + '.';
  box.dataset.after = expAbs;
  if (state !== "ok") loadBackup(box);
  const tk = box.closest(".tk-box"); if (tk) fitTicketHeight(Number(tk.dataset.rank));
}
async function loadBackup(box) {
  const out = box.querySelector(".conn-out"), btn = box.querySelector("[data-backup]");
  const route = lastData.routes.find((r) => r.rank === Number(box.dataset.rank)), i = Number(box.dataset.i);
  const prev = route.legs[i - 1], leg = route.legs[i];
  // Backups leave after the earlier train arrives (live estimate if known) plus 20 min, excluding the planned train.
  const after = (box.dataset.after ? Number(box.dataset.after) : mOf(prev.arr)) + 20;
  if (btn) btn.remove();
  out.innerHTML = '<span class="live-hint">Finding backup trains from ' + name(leg.from) + '…</span>';
  try {
    const res = await fetch("/api/backup?" + new URLSearchParams({ from: leg.from, to: box.dataset.to, date: box.dataset.date, after })); const r = await res.json();
    if (!res.ok) throw new Error(r.error);
    const list = r.routes.filter((x) => !(x.legs[0].trainNo === leg.trainNo && x.depart.time === leg.dep.time && x.depart.dayOffset === leg.dep.dayOffset)).slice(0, 3);
    out.innerHTML = list.length
      ? '<p class="conn-sub">Backup plan from ' + name(leg.from) + ' to ' + name(box.dataset.to) + '</p><ul class="conn-list">' + list.map((x) => '<li><div class="cb-when"><b>' + clock(x.depart) + '</b><span>→ ' + clock(x.arrive) + '</span></div>' +
          '<div class="cb-trains">' + x.legs.map((l) => '<span><b>' + esc(l.trainNo) + '</b> ' + esc(l.trainName) + '</span>').join('<i>→</i>') + '<small>' + esc(x.durationText) + ' · ' + (x.changes ? x.changes + ' change' + (x.changes > 1 ? 's' : '') : 'direct') + ' · wait ' + minsText(x.waitFromArrival + 20) + '</small></div>' +
          '<div class="cb-fare">₹' + x.fareEstimate + '</div></li>').join("") + '</ul>'
      : '<p class="conn-sub">No backup train from ' + name(leg.from) + ' in the next day. Check the station enquiry or a bus.</p>';
  } catch (err) { out.innerHTML = '<span class="live-err">' + esc(err.message || "Could not find backups") + '</span>'; }
  const tk = box.closest(".tk-box"); if (tk) fitTicketHeight(Number(tk.dataset.rank));
}
$("results").addEventListener("click", (e) => { const b = e.target.closest("[data-backup]"); if (b) loadBackup(b.closest(".conn-box")); });
