# YouNeeK™ Satellite Tracker™ — Starlit Tracker™

Real-time 3D satellite tracking on an interactive Earth globe — see what's flying overhead right now, plus live flights, earthquakes, wildfires, natural events and US severe-weather alerts. **Real data only: no mock, sample, random or placeholder entities anywhere in the UI.** If a feed fails, the layer shows an honest error naming its source; every layer lists its source and last-updated time.

Live at [https://starlit.youneek.dev](https://starlit.youneek.dev) (Cloudflare Worker `starlit-tracker`).

## Features

- **Live 3D Earth Globe** — Interactive globe with satellite overlays and country borders (instanced point clouds per group/layer, so thousands of entities stay cheap)
- **2D Map View** — Flat equirectangular canvas map showing the same layers; toggle with the HUD `3D/2D` buttons, the `V` key, or `?view=map`
- **Control-room HUD** — Top status bar with UTC/Zulu clock, connection status, active-layer and entity counts; left-rail layer panel; floating panels; monospace/tactical dark styling, usable on mobile
- **Multiple Satellite Groups** — Starlink, ISS/space stations, active, GPS, weather, science (CelesTrak TLE via `/api/tle`)
- **Live Flights** — Real ADS-B aircraft from adsb.lol, merged from regional hub queries, plotted on globe and map with click-for-details (callsign, registration, type, altitude, speed, heading)
- **Earthquakes** — USGS magnitude 2.5+ (past day) with magnitude/depth details
- **Wildfires & Natural Events** — NASA EONET reported wildfires, storms, volcanoes, floods and more
- **Severe Weather Alerts (US)** — NOAA/NWS active alerts that publish polygon geometry (the layer states how many active alerts have no polygon and so are not plotted)
- **Live Event Feed** — Streams newly observed real events (new quakes, alerts, events) from the enabled feeds; click an entry to inspect it
- **Time Simulation** — Play, pause, scrub, and loop through a 24-hour UTC day at variable speeds (applies to satellite positions; live feeds always show their latest real data with an updated-at time)
- **Satellite Search** — Find and focus on any tracked object by name
- **Info Panels** — Click any satellite, aircraft or event for its real details and a link to the source record where available
- **AR Mode** — Point your device at the sky using device orientation
- **Zoom Controls** — Pinch or button zoom on desktop and mobile
- **Keyboard Shortcuts** — `?` help overlay, `F` fullscreen, `R` reset view, `V` 3D/2D, `E` event feed, `1–9` toggle layers in panel order, `Esc` close. Shortcuts never fire while typing in search.

## Data sources (all keyless, no API keys required)

| Layer | Source | Worker route | Fresh cache |
| --- | --- | --- | --- |
| Satellite groups | [CelesTrak](https://celestrak.org/) TLE | `GET /api/tle?group=` | ~2 h |
| Live flights | [adsb.lol](https://adsb.lol/) public ADS-B API (regional hubs, merged + deduped; respects its ~1 req/s guidance by fanning out sequentially, only on cache miss) | `GET /api/flights` | 90 s |
| Earthquakes | [USGS](https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson) GeoJSON | `GET /api/quakes` | 120 s |
| Wildfires | [NASA EONET](https://eonet.gsfc.nasa.gov/) wildfires category (reported events, last 30 days) | `GET /api/fires` | 10 min |
| Natural events | NASA EONET open events (storms, volcanoes, floods, ice, …; wildfires excluded — separate layer) | `GET /api/events` | 10 min |
| Severe weather (US) | [NOAA / NWS](https://api.weather.gov/alerts/active) active alerts | `GET /api/alerts` | 180 s |

Notes and limits, honestly stated:

- **No API keys are needed or used.** NASA FIRMS satellite fire detections would need a `MAP_KEY`, so wildfires use keyless NASA EONET event reports instead; that is reporting, not per-hotspot satellite detection.
- adsb.lol is regional: the flights layer merges 9 hub areas (North/South America, Europe, Middle East, East/Southeast Asia, Oceania) and says so in the panel. Aircraft outside those areas are not shown. OpenSky was evaluated and not used (slow/unreliable anonymously); airplanes.live now requires a key.
- Every Worker feed route validates the upstream payload, caches the normalized result in the Cache API, serves the last cached copy marked stale if the upstream fails, and otherwise returns an honest `502` naming the source — never invented data.
- Satellite groups go further, because CelesTrak refuses repeat downloads of a group inside its ~2h update window (HTTP 403) and the Cache API is per-colo and evictable, so it cannot be the fallback of record: `/api/tle` keeps the last good payload per group in a durable KV namespace (`TLE_KV`), serves a fresh KV copy from any colo without re-asking CelesTrak, and otherwise serves that real copy with `X-TLE-Stale: true` and `X-TLE-Fetched-At` headers. Failed upstream attempts back off for 15 minutes, and upstream fetches time out after 8s instead of hanging. With no copy at all, the route returns an honest `502`.

## Running Locally

```bash
git clone https://github.com/AndrewGrayYouNeeK/youneek-satellite-tracker.git
cd youneek-satellite-tracker
npm install
npm run build
npx wrangler dev   # serves the app AND the /api/* Worker routes locally
```

Open the URL wrangler prints. (`npm run dev` also works for UI work, but the `/api/*` feed routes only exist under `wrangler dev` or the deployed Worker.)

## Deployment

Production runs on **Cloudflare Workers** as a static-asset Worker with a small API script, served at [https://starlit.youneek.dev/](https://starlit.youneek.dev/).

The repository ships a `wrangler.jsonc` that deploys the Vite build output (`dist/`) as Workers static assets with single-page-application routing (`not_found_handling = "single-page-application"`), so React Router works at the domain root. `worker/index.js` routes `/api/tle` and the feed routes above (`/api/flights`, `/api/quakes`, `/api/fires`, `/api/events`, `/api/alerts`) through `worker/tle.js` / `worker/feeds.js`, which fetch the public upstreams — no API keys — cache in the [Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/), and serve the last cached copy if an upstream fails. `/api/tle` additionally uses the KV namespace below as its durable fallback. `/api/*` runs the Worker first; every other path is a static asset.

**One-off deploy-time setup for `/api/tle`:** the `TLE_KV` KV namespace must be created once and its real id pasted into `wrangler.jsonc` (the committed ids are all-zero placeholders) before deploying:

```bash
npx wrangler kv namespace create TLE_KV
npx wrangler kv namespace create TLE_KV --preview
```

No other Cloudflare resources are created or changed by this repo. Deploy with:

```bash
npm run deploy
```

This builds the app and runs `wrangler deploy` using the `starlit-tracker` Worker config. DNS and the `starlit.youneek.dev` custom domain are configured separately in the Cloudflare dashboard — nothing in this repo creates or changes DNS records.

A GitHub Pages workflow (`.github/workflows/pages.yml`) is still available as a mirror of the static build. It does not run the Worker, so satellite groups load from the Cloudflare deployment, not from the Pages URL.

## Tech Stack

- React + Vite
- Three.js for 3D globe rendering, canvas for the 2D map
- CelesTrak, adsb.lol, USGS, NASA EONET and NOAA/NWS public APIs (via the Worker)
- Tailwind CSS + shadcn/ui components

## Built By

Andrew Gray — [YouNeeK™](https://github.com/AndrewGrayYouNeeK)

YouNeeK™ · © 2026 Andrew Gray
