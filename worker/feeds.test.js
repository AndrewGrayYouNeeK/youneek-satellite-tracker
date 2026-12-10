import assert from 'node:assert/strict';
import test from 'node:test';
import { FLIGHT_HUBS, handleFeedRequest } from './feeds.js';

const FLIGHTS = {
  now: 1796900000000,
  ac: [
    { hex: 'ABC123', flight: 'TST1  ', r: 'N1', t: 'B738', alt_baro: 35000, gs: 450, track: 90, baro_rate: 0, lat: 40, lon: -75, squawk: '1200' },
    { hex: 'def456', lat: 51.5, lon: 0.1 },
    { hex: 'bad', lat: 999, lon: 0 },
    { flight: 'NOHEx', lat: 1, lon: 1 },
  ],
};
const QUAKES = {
  type: 'FeatureCollection',
  features: [
    { id: 'q1', properties: { mag: 5.1, place: 'Test City', time: 1796900000000, url: 'https://example.test/q1' }, geometry: { type: 'Point', coordinates: [-122, 37, 10] } },
    { id: 'q2', properties: { mag: null, place: 'No geometry', time: 1 }, geometry: null },
  ],
};
const EONET = {
  events: [{
    id: 'EONET_1', title: 'Wildfire - Test', link: 'https://example.test/e1',
    categories: [{ id: 'wildfires', title: 'Wildfires' }],
    sources: [{ id: 'IRWIN', url: 'https://example.test' }],
    geometry: [{ date: '2026-12-01T00:00:00Z', type: 'Point', coordinates: [-110, 35] }],
  }],
};
const ALERTS = {
  type: 'FeatureCollection',
  features: [
    { id: 'a1', properties: { event: 'Tornado Warning', severity: 'Severe', areaDesc: 'Test County', onset: '2026-12-10T00:00:00Z', expires: '2026-12-10T01:00:00Z' }, geometry: { type: 'Polygon', coordinates: [[[-90, 35], [-89, 35], [-89, 36], [-90, 36], [-90, 35]]] } },
    { id: 'a2', properties: { event: 'County-only alert' }, geometry: null },
  ],
};

class MemoryCache {
  constructor() { this.map = new Map(); }
  async match(request) { const stored = this.map.get(request.url); return stored ? stored.clone() : undefined; }
  async put(request, response) { this.map.set(request.url, response.clone()); }
  async rewriteCachedAt(url, iso) {
    const stored = this.map.get(url);
    const headers = new Headers(stored.headers);
    headers.set('X-Cached-At', iso);
    this.map.set(url, new Response(await stored.text(), { status: 200, headers }));
  }
}

function harness() {
  const cache = new MemoryCache();
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const href = String(url);
    calls.push(href);
    if (harness.behavior === 'fail') return new Response('nope', { status: 503 });
    if (harness.behavior === 'html') return new Response('<html>blocked</html>', { status: 200 });
    if (href.includes('adsb.lol')) return Response.json(FLIGHTS);
    if (href.includes('usgs')) return Response.json(QUAKES);
    if (href.includes('eonet')) return Response.json(EONET);
    if (href.includes('weather.gov')) return Response.json(ALERTS);
    return new Response('unknown', { status: 404 });
  };
  return {
    cache, calls,
    async request(path, method = 'GET') {
      const pending = [];
      const response = await handleFeedRequest(new Request(`https://starlit.youneek.dev${path}`, { method }), {
        cache, waitUntil(p) { pending.push(p); },
      });
      await Promise.all(pending);
      return response;
    },
    restore() { globalThis.fetch = original; },
  };
}
harness.behavior = 'ok';

test('flights: regional fan-out, dedupe, cache hit, honest 405/404', async (t) => {
  const api = harness();
  t.after(() => api.restore());
  assert.equal((await api.request('/api/nope')).status, 404);
  assert.equal((await api.request('/api/flights', 'POST')).status, 405);

  const miss = await api.request('/api/flights');
  assert.equal(miss.status, 200);
  assert.equal(miss.headers.get('X-Feed-Cache'), 'MISS');
  const body = await miss.json();
  assert.equal(body.source, 'adsb.lol (ADS-B, keyless public API)');
  assert.equal(body.count, 2);
  assert.equal(body.items[0].callsign, 'TST1');
  assert.equal(body.items[0].altitudeFt, 35000);
  assert.equal(api.calls.filter((u) => u.includes('adsb.lol')).length, FLIGHT_HUBS.length);

  const hit = await api.request('/api/flights');
  assert.equal(hit.headers.get('X-Feed-Cache'), 'HIT');
  assert.equal(api.calls.filter((u) => u.includes('adsb.lol')).length, FLIGHT_HUBS.length);
});

test('quakes, fires, events and alerts parse real-shaped payloads', async (t) => {
  const api = harness();
  t.after(() => api.restore());

  const quakes = await (await api.request('/api/quakes')).json();
  assert.equal(quakes.count, 1);
  assert.equal(quakes.items[0].magnitude, 5.1);
  assert.equal(quakes.items[0].depthKm, 10);

  const fires = await (await api.request('/api/fires')).json();
  assert.equal(fires.count, 1);
  assert.equal(fires.items[0].kind, 'fire');
  assert.deepEqual(fires.items[0].sourceNames, ['IRWIN']);

  const events = await (await api.request('/api/events')).json();
  assert.equal(events.count, 0, 'wildfires are excluded from the general events layer');

  const alerts = await (await api.request('/api/alerts')).json();
  assert.equal(alerts.count, 1, 'alerts without polygon geometry are not plotted');
  assert.match(alerts.note, /1 of 2/);
  assert.equal(alerts.items[0].severity, 'Severe');
});

test('upstream failure: stale cache when available, honest 502 otherwise', async (t) => {
  const api = harness();
  t.after(() => api.restore());
  harness.behavior = 'ok';
  const ok = await api.request('/api/quakes');
  assert.equal(ok.status, 200);
  await ok.arrayBuffer();

  await api.cache.rewriteCachedAt('https://starlit.youneek.dev/api/quakes', '2020-01-01T00:00:00.000Z');
  harness.behavior = 'fail';
  const stale = await api.request('/api/quakes');
  assert.equal(stale.status, 200);
  assert.equal(stale.headers.get('X-Feed-Cache'), 'STALE');
  assert.equal((await stale.json()).stale, true);

  const missing = await api.request('/api/fires');
  assert.equal(missing.status, 502);
  const payload = await missing.json();
  assert.match(payload.error, /NASA EONET/);
  assert.equal(payload.items, undefined, 'a failed feed must never invent items');

  harness.behavior = 'html';
  const badPayload = await api.request('/api/alerts');
  assert.equal(badPayload.status, 502);
});
