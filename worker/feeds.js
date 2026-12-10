// Worker proxy routes for the non-satellite feeds. Every route fetches a
// real public upstream, normalizes it with the shared parsers in
// src/lib/feeds.js, caches the normalized JSON in the Cache API, and serves
// the last cached copy (marked STALE) if the upstream fails. When there is
// no cached copy it returns an honest 502 naming the source — it never
// invents data.

import {
  FEED_SOURCES,
  parseEonet,
  parseFlights,
  parseNwsAlerts,
  parseQuakes,
} from '../src/lib/feeds.js';

const STORE_SECONDS = 24 * 60 * 60;
const MAX_BYTES = 24 * 1024 * 1024;
const USER_AGENT = 'StarlitTracker/1.0 (+https://starlit.youneek.dev)';

// adsb.lol asks clients to stay at or below roughly one request per second.
// The Worker therefore fans out sequentially over a small set of regional
// hubs, only on a cache miss, and caches the merged result.
export const FLIGHT_HUBS = [
  { name: 'North America (central)', lat: 39.8, lng: -98.6, distNm: 250 },
  { name: 'North America (east)', lat: 38.9, lng: -77.0, distNm: 250 },
  { name: 'North America (west)', lat: 40.6, lng: -111.9, distNm: 250 },
  { name: 'South America', lat: -15.8, lng: -47.9, distNm: 250 },
  { name: 'Europe', lat: 50.1, lng: 8.6, distNm: 250 },
  { name: 'Middle East', lat: 25.2, lng: 55.3, distNm: 250 },
  { name: 'East Asia', lat: 35.7, lng: 139.7, distNm: 250 },
  { name: 'Southeast Asia', lat: 1.35, lng: 103.8, distNm: 250 },
  { name: 'Oceania', lat: -33.9, lng: 151.2, distNm: 250 },
];

function jsonResponse(body, status, cacheStatus, maxAge) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${maxAge}`,
      'X-Feed-Cache': cacheStatus,
    },
  });
}

function jsonError(status, error, source) {
  return new Response(JSON.stringify({ error, source }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function cacheAgeSeconds(response) {
  const stamped = Date.parse(response.headers.get('X-Cached-At') || '');
  if (!Number.isNaN(stamped)) return Math.max(0, (Date.now() - stamped) / 1000);
  return 0;
}

async function fetchJson(url, { accept = 'application/json' } = {}) {
  const init = { headers: { Accept: accept, 'User-Agent': USER_AGENT } };
  if (typeof caches !== 'undefined') init.cf = { cacheTtl: 0 };
  const upstream = await fetch(url, init);
  if (!upstream.ok) throw new Error(`Upstream responded ${upstream.status}`);
  const declared = Number(upstream.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BYTES) throw new Error('Upstream payload is too large');
  const text = await upstream.text();
  if (text.length > MAX_BYTES) throw new Error('Upstream payload is too large');
  return JSON.parse(text);
}

async function fetchFlights() {
  const payloads = [];
  const failures = [];
  for (const hub of FLIGHT_HUBS) {
    try {
      const payload = await fetchJson(`https://api.adsb.lol/v2/lat/${hub.lat}/lon/${hub.lng}/dist/${hub.distNm}`);
      if (!Array.isArray(payload?.ac)) throw new Error('Unexpected adsb.lol payload');
      payloads.push(payload);
    } catch (err) {
      failures.push(`${hub.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (payloads.length === 0) throw new Error(`All adsb.lol regional queries failed (${failures.join('; ')})`);
  const items = parseFlights(payloads);
  return {
    items,
    note: `Regional ADS-B coverage around ${payloads.length}/${FLIGHT_HUBS.length} hubs via adsb.lol; aircraft outside those areas are not shown.`,
  };
}

const ROUTES = {
  '/api/flights': {
    feed: 'flights',
    freshSeconds: 90,
    async load() {
      const { items, note } = await fetchFlights();
      return { items, note };
    },
  },
  '/api/quakes': {
    feed: 'quakes',
    freshSeconds: 120,
    async load() {
      const payload = await fetchJson(FEED_SOURCES.quakes.sourceUrl);
      if (!Array.isArray(payload?.features)) throw new Error('Unexpected USGS payload');
      return { items: parseQuakes(payload), note: 'Magnitude 2.5+ earthquakes, past day (USGS).' };
    },
  },
  '/api/fires': {
    feed: 'fires',
    freshSeconds: 600,
    async load() {
      const payload = await fetchJson('https://eonet.gsfc.nasa.gov/api/v3/categories/wildfires?days=30&limit=500');
      if (!Array.isArray(payload?.events)) throw new Error('Unexpected NASA EONET payload');
      return { items: parseEonet(payload, { kinds: ['fire'] }), note: 'Open wildfire events reported to NASA EONET in the last 30 days. This is event reporting, not satellite hotspot detection (NASA FIRMS needs a MAP_KEY).' };
    },
  },
  '/api/events': {
    feed: 'events',
    freshSeconds: 600,
    async load() {
      const payload = await fetchJson('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30&limit=500');
      if (!Array.isArray(payload?.events)) throw new Error('Unexpected NASA EONET payload');
      return {
        items: parseEonet(payload, { kinds: ['storm', 'volcano', 'flood', 'ice', 'drought', 'dust', 'landslide', 'snow', 'temperature'] }),
        note: 'Open NASA EONET natural events (excluding wildfires, which are a separate layer).',
      };
    },
  },
  '/api/alerts': {
    feed: 'alerts',
    freshSeconds: 180,
    async load() {
      const payload = await fetchJson('https://api.weather.gov/alerts/active?status=actual', { accept: 'application/geo+json' });
      if (!Array.isArray(payload?.features)) throw new Error('Unexpected NWS payload');
      const items = parseNwsAlerts(payload);
      return {
        items,
        note: `Active US National Weather Service alerts with a published polygon (${items.length} of ${payload.features.length} active alerts have polygon geometry and can be plotted).`,
      };
    },
  },
};

export function feedRoutePaths() {
  return Object.keys(ROUTES);
}

export async function handleFeedRequest(request, { cache, waitUntil }) {
  const url = new URL(request.url);
  const route = ROUTES[url.pathname];
  if (!route) return jsonError(404, 'Unknown feed', null);
  if (request.method !== 'GET') return jsonError(405, 'Method not allowed', FEED_SOURCES[route.feed].source);

  const source = FEED_SOURCES[route.feed];
  const cacheKey = new Request(new URL(url.pathname, url.origin), { method: 'GET' });
  const cached = await cache.match(cacheKey);
  const age = cached ? cacheAgeSeconds(cached) : Infinity;
  if (cached && age < route.freshSeconds) {
    const body = await cached.clone().json();
    return jsonResponse(body, 200, 'HIT', Math.max(0, Math.floor(route.freshSeconds - age)));
  }

  try {
    const { items, note } = await route.load();
    const body = {
      feed: route.feed,
      source: source.source,
      sourceUrl: source.sourceUrl,
      fetchedAt: new Date().toISOString(),
      count: items.length,
      note: note || null,
      items,
    };
    const stored = new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${STORE_SECONDS}`,
        'X-Cached-At': new Date().toISOString(),
      },
    });
    waitUntil(cache.put(cacheKey, stored.clone()).catch((err) => {
      console.error(JSON.stringify({ event: 'feed_cache_put_failed', feed: route.feed, message: err instanceof Error ? err.message : String(err) }));
    }));
    return jsonResponse(body, 200, 'MISS', route.freshSeconds);
  } catch (err) {
    console.error(JSON.stringify({ event: 'feed_upstream_error', feed: route.feed, message: err instanceof Error ? err.message : String(err) }));
    if (cached) {
      const body = await cached.clone().json();
      return jsonResponse({ ...body, stale: true }, 200, 'STALE', 60);
    }
    return jsonError(502, `Could not load data from ${source.source}`, source.source);
  }
}
