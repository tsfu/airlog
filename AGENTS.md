# AGENTS.md — AirLog

Guidance for AI agents working in this repo. Read this first, then [README.md](README.md) for the user-facing feature tour.

AirLog is a personal, non-commercial flight log: a static single-page app (plain JS, no build, no framework) hosted on
GitHub Pages at `https://tsfu.github.io/airlog/`. A Cloudflare Worker in `worker/` is the only server-side code.

## Run locally

```bash
npx http-server .        # serves on http://localhost:8080
```

- The Worker's CORS allowlist accepts the GitHub Pages origin and `localhost` / `127.0.0.1` on any port.
- There is no `package.json`, bundler, linter or CI; unit tests use Node's built-in runner. Do not add npm tooling unless the owner asks.

## Layout

| Path | What it is |
|---|---|
| `index.html` | The whole app shell: navbar, all four tab panels, trip modal, CDN includes, inline `@font-face` |
| `main.js` | App init, `openTab()` tab switching, trip storage (IndexedDB → localStorage fallback), trip form + "Find my flight" |
| `utils.js` | Data loading into global `Map`s (`airportDataMap`, `airlineDataMap`, `aircraftDataMap`), normalizers, distance/duration math, FR24 CSV import, Cesium route drawing |
| `table.js` | Trips table rendering, search (debounced), edit row |
| `stats.js` | Stats tab aggregations and `loadStats()` |
| `radar.js` | Radar tab, one IIFE; exposes only `window.initRadarTab` |
| `styles.css` | Styles for every tab except Radar |
| `radar.css` | All Radar styles (keep radar rules out of `styles.css`) |
| `worker/` | Cloudflare Worker (`worker.js`, `wrangler.toml`, deploy guide in `worker/README.md`) |
| `data/` | `airports.csv`, `airlines.json`, `aircrafts.json`, `sample_trips.json` |
| `assets/` | `airline_logos/<ICAO>.png`, `airline_banners/<ICAO>.png`, `DepartureMono-Regular.woff2`, icons |
| `test/` | Unit tests (`*.test.js`) and `harness.js`, which loads the app scripts into Node |

## How the code fits together

- **No ES modules.** Scripts load in order at the end of `index.html`: CDN libs, then `utils.js` → `table.js` → `stats.js` → `main.js` → `radar.js`.
  Everything except `radar.js` shares the global scope, so check for name clashes before adding a top-level function.
- **jQuery 3.7.1** is used across `main.js`, `table.js`, `stats.js` and `utils.js`. `radar.js` uses plain DOM APIs; keep it that way.
- **Tabs:** each panel is a `.tab-content` div. Nav links are hash URLs (`#globe`, `#trips`, `#stats`, `#radar`); `TAB_ROUTES`
  in `main.js` maps them to panel ids and `openTab(route)` runs on `hashchange` and page load. The Radar tab is initialized
  lazily on first open via `window.initRadarTab()`. A new tab needs a navbar link, a panel, a `TAB_ROUTES` entry, and (if heavy) a lazy init hook.
- **Trips** live in IndexedDB (`airlog` DB, `trips` store, keyPath `id`) with a localStorage fallback (`tripsStorage`).
  Trip shape is documented in README → Data Model. Required: `departureIATA`, `arrivalIATA`, `takeOffTime`, `landingTime`.
- **Codes:** airports by IATA, airlines by **ICAO** (3-letter), aircraft by IATA designator. Logo/banner files are named by airline ICAO.

## External services and assets

| Service | Used by | Notes |
|---|---|---|
| Cesium ion | Globe | Token from `resolveCesiumToken()` in `main.js` |
| AeroDataBox (RapidAPI) | Find my flight | Only through the Worker `/` route; key is a Cloudflare secret `RAPIDAPI_KEY` |
| adsb.lol, adsb.fi | Radar | Through the Worker `/adsb` route; direct browser calls are a last-resort fallback (usually CORS-blocked) |
| ADSBDB | Radar | Worker enriches callsigns with route data (capped per request) |
| Nominatim (OSM) | Radar slides | Reverse geocoding for the `@ CITY, ST` label; no key |
| OpenStreetMap tiles + Leaflet 1.9.4 | Radar map | Leaflet loads on first Radar open via `loadLeaflet()`; its URLs and SRI hashes are `LEAFLET_CSS`/`LEAFLET_JS` in `radar.js` |
| VT323 (Google Fonts) | Radar Show Map button, slide counter | |
| Departure Mono (self-hosted, SIL OFL) | Radar slide cards | **Not on Google Fonts.** Keep its `@font-face` inline in `index.html`; moving it into `radar.css` broke loading |

All CDN `<script>`/`<link>` tags are **version-pinned with SRI hashes**. Keep that when adding or upgrading a library.

## Cloudflare Worker

- Routes: `/?no=<flight>&date=YYYY-MM-DD` (flight lookup, cached 24 h) and `/adsb?lat=&lon=&dist=` (ADS-B, cached 20 s, stale fallback up to 5 min).
- Every upstream fetch has an `AbortController` timeout; keep it that way, since a hung upstream caused most early scan failures.
- **Editing `worker/worker.js` does nothing until it is redeployed** (dashboard paste or `wrangler deploy`). Tell the owner when a change needs a redeploy.
- Allowed origins are `ALLOWED_ORIGINS` at the top of `worker.js`.
- Never put API keys in the repo, the browser code, or chat output.

## Radar tab notes

- All state is in the `state` object in `radar.js`; DOM refs are cached in `els` by `cacheElements()`. Tunables are the
  constants at the top (`RADAR_IDLE_MS`, `RADAR_SLIDESHOW_MS`, `RADAR_MAP_PROMPT_MS`, `ADSB_FETCH_TIMEOUT_MS`).
- Layout is a CSS grid on `#radarLayout`, switched by classes: `radar-show-cards` (map 70% / cards 30%),
  `radar-screensaver` (Flightwall Slides), `radar-show-map-prompt`, `radar-in-fullscreen`.
- Screensaver pitfalls already fixed; don't regress them:
  - The screensaver sidebar is `position: fixed; inset: 0` so it covers the navbar in fullscreen.
  - Call `map.invalidateSize()` **after** the 0.35 s grid transition (currently 380 ms) when leaving the screensaver.
  - Leaflet `moveend`/`dragend` and the layout `mouseenter` must be ignored while `state.screensaverMode` is true,
    otherwise fullscreen resizes pop the Show Map prompt.
- Slides only include flights with a known airline (`hasAirlineLogo`); the card list shows all flights.
- Slide text sizes use `clamp(…, vh, …)` and `white-space: nowrap` + `overflow: hidden` so long values can't break the 16:9 card.

## Conventions

- JS: 2-space indent, double quotes, semicolons, `const`/`let`. Console messages use `WARN:` / `ERROR:` prefixes.
- CSS: 4-space indent, kebab-case classes, IDs for one-off elements.
- **Escape all external data** (API responses, user input) with `escapeHtml()` before putting it into `innerHTML`.
- Every `fetch` to a third party gets a timeout (`AbortController`) and a user-visible failure message.
- Keep diffs focused; don't reformat unrelated code.

## Validate before handing over

Run the unit tests (Node 20+, no npm) and syntax-check every changed JS file:

```bash
node --test test/*.test.js
node -e "new Function(require('fs').readFileSync('radar.js','utf8')); console.log('ok')"
```

- `test/harness.js` runs the real `utils.js`, `table.js`, `stats.js` and `main.js` in a Node `vm` context with fakes for
  the DOM, jQuery, Cesium, storage and GeoTZ. Tests drive the app like a user (`submitTripForm`, `editTrip`,
  `deleteTrip`, `importJson`, `importFR24`, `exportJson`) or call its global functions through `app.eval("name")`.
- luxon and PapaParse are downloaded from the exact `index.html` CDN URLs on first run, checked against their SRI
  hashes, and cached in `test/.cache/` (gitignored).
- Timezones come from `AIRPORT_TIMEZONES` in the harness; add an airport there before using it in a duration test.
- Add or update tests with every logic change. `radar.js` (an IIFE) and the Worker have no unit tests yet.
- Objects from the app live in another realm: wrap them with `plain()` (or `app.trips`) before `deepStrictEqual`.

Then check in the browser (the owner usually does this; ask rather than assume):
Globe renders routes, Trips add/edit/delete/import/export work, Stats load, Radar scan → cards → slides → Show Map → fullscreen.
Changes to shared globals or `index.html` can break any tab, so check all four.

## Docs and releases

- **CHANGELOG.md**: newest first, `## [x.y.z] - YYYY.MM.DD` with `#### Added / Changed / Fixed / Removed` sections, one short line per item.
- **README.md**: one `###` section per tab under Usage, plus the TOC and the tab list. Update both when adding a user-visible feature or a new data source/API.

## Git

- **This is a public GitHub repo.** Only commit app code, data, assets and docs. Temporary local files for tooling or
  testing (previews, scratch scripts, editor/extension-generated files such as `.github/instructions/`) are fine to
  create, but never commit them; delete them when done. Check `git status` before every commit.
- `main` is what GitHub Pages serves. Work on a feature branch and open a PR to `main` on GitHub (`tsfu/airlog`).
- PRs are squash-merged. To keep using a branch afterwards, replay only the new commits:
  `git rebase --onto origin/main <last-merged-commit>`, then `git push --force-with-lease`.
- Commit, push or force-push only when the owner asks.
