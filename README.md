# RailMitra — Smart Train Journey Planner

## Run

```sh
npm install
npm start
```

Open http://localhost:3000. Run checks with `npm test`.

## Features

- Direct and multi-change route planning
- Smart, duration, change, arrival, wait, fare and least-crowded sorting
- Arrive-by and direct-only journey filters
- Expandable leg-by-leg timeline with transfer wait details
- Quick date selection, swap stations and dark/light theme
- Saved journeys in browser local storage
- Printable/PDF-friendly journey summary
- Running days for every train (counted from the station you board at)
- All stops in between for each train, folded away until needed
- Route map of the whole journey, one colour per train (Leaflet + OpenStreetMap; needs internet)
- "Best journey by day" strip comparing the fastest trip over 7 days
- Find a train by number or name, with its full timetable, halts, running days and map
- Share a search as a link, share a journey on WhatsApp, add a journey to your calendar (.ics)
- Usual coach classes, an estimated fare for every class (by distance) and an estimated crowd level per train and per class
- "Crowd by train" list ranking every train in the results from most to least crowded
- Coach layout for every train: usual coach order from the engine (H1, A1, B1, S1, GS, PC…), coach counts per class, pantry car or not, and how food is served on board
- Running status: where each train should be right now from the timetable (shown on the map), plus live delay, current station and next halt from RailRadar when a key is set
- Optional live seat availability and actual coach composition (needs free API keys, below)
- Timetable and health API endpoints
- Full-screen photo home page with a one-line search bar, popular routes, and About, FAQ, Terms and Privacy pages (`public/*.html`; shared nav, theme and menu in `public/site.js` and `public/site.css`)

## Deploy on Vercel

The repo is ready for Vercel: `public/` is served as static files and `api/index.js` runs the
Express app as a serverless function for every `/api/*` request (see `vercel.json`).

1. Open https://vercel.com/new, sign in with GitHub and import this repository.
2. Keep the defaults (Framework Preset: Other) and press **Deploy**.
3. Optional: add `IRCTC_DEV_KEY` and `RAILRADAR_KEY` under Project → Settings → Environment
   Variables for live seats and coaches, then redeploy.

Every push to `main` deploys again automatically.

## All-India timetable

`data/india.json` holds about 8,550 Indian Railways stations and 9,800 trains, with only the
stations where each train actually halts and the days each train runs. It is built from the
community GTFS feed of Indian Railways, fetched from NTES (version 2026-08-30;
[Neo2308](https://github.com/Neo2308), packaged by [reclaimchennai/India_GTFS](https://github.com/reclaimchennai/India_GTFS)):

```sh
curl -L -o /tmp/ir.zip https://raw.githubusercontent.com/reclaimchennai/India_GTFS/main/india/indian-railways.zip
unzip -o /tmp/ir.zip -d /tmp/ir-gtfs
npm run import-data -- /tmp/ir-gtfs
```

The server uses it automatically when the file exists. Run `RAILMITRA_DATA=sample npm start`
to use the small demo timetable (`data/timetable.json`) instead.

Limits of this data: it is a community snapshot, not official. Validity dates in the feed are
unreliable, so regular trains are kept regardless of them; special trains (numbers starting
with 0) are dropped once their run has ended. Re-run the import to pick up a newer feed.

The older 2016 [datameet/railways](https://github.com/datameet/railways) importer is still
available as `npm run import-data-2016 -- <path>`.

## Live seat availability and coaches (optional)

Each train in the journey details has **Check seats** (live availability: AVAILABLE / RAC / WL,
by class and quota) and **Actual coaches** (real coach composition). They use two unofficial
third-party APIs, each needing your own free key:

| Feature | Service | Free plan | Get a key |
|---|---|---|---|
| Seat availability | irctc.dev | 10,000 credits | Sign in with Google at https://irctc.dev/dashboard |
| Coach composition | RailRadar | 100 requests/month | Sign up at https://railradar.in/developers |

```sh
cp .env.example .env   # then paste the keys into .env
npm start
```

Keep `.env` private and don't share the keys. A request is sent only when a button is pressed,
and answers are cached in memory briefly (seats 2 minutes, coaches 12 hours). Neither service
is affiliated with Indian Railways or IRCTC, and their free plans are for non-commercial use.
Without keys the rest of the app works as before, and the buttons say that the key is missing.

Without these, the class chips show the usual classes for the train type, and the crowd level is
an estimate from the train type, class, rush hours and Friday/Sunday travel (there is no public
occupancy data).

The coach layout is the usual Indian Railways rake for the train's type, sized by how long it runs
(a pantry car on long Mail/Express runs of 14 hours or more and on Rajdhani, Duronto, Humsafar and AC
Express). Real rakes differ by train; **Actual coaches** shows the real composition when a RailRadar key
is set.

Fares are estimates too: distance is measured along the train's halts (station coordinates plus 12%
for curves), then approximate 2025 per-km rates per class are applied, with reservation and superfast
charges, minimum distances, cheaper rates beyond 1,000 km and a premium on Rajdhani, Shatabdi,
Duronto, Vande Bharat, Tejas and Humsafar. Expect them within about 10% of IRCTC; check IRCTC
before booking. A journey's headline fare is its cheapest reserved class.

## API

- `GET /api/stations?q=indore`
- `GET /api/trains`
- `GET /api/search?from=INDB&to=MHRG&date=2026-12-07&sortBy=smart&maxChanges=2`
- `GET /api/health`
- `GET /api/flex?from=INDB&to=MHRG&date=2026-12-07&days=7` (fastest journey per day)
- `GET /api/train-search?q=malwa` and `GET /api/train/12919` (train lookup and full timetable)
- `GET /api/availability?train=12465&from=INDB&to=JP&date=2026-12-07&class=3A&quota=GN` (needs `IRCTC_DEV_KEY`)
- `GET /api/coaches/12465` (needs `RAILRADAR_KEY`)
- `GET /api/position/12951` (timetable position now, no key)
- `GET /api/live/12951?date=2026-12-07` (live running status, needs `RAILRADAR_KEY`)

## Notes

The timetables and fare estimates are for demonstration only; they are not live Indian Railways information.
