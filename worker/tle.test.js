import assert from 'node:assert/strict';
import test from 'node:test';
import { handleTleRequest, kvTleStore, FRESH_SECONDS, FAILURE_COOLDOWN_SECONDS } from './tle.js';

const TLE = `ISS (ZARYA)
1 25544U 98067A   19156.50918981  .00003075  00000-0  59442-4 0  9992
2 25544  51.6433  93.6376 0001413  40.0844  52.1372 15.51123447217101
`;

const CELESTRAK_403 = 'GP data has not updated since your last successful download of GROUP=starlink at 2026-12-10 12:00:00. Data is updated once every 2 hours.';

class MemoryCache {
  constructor() {
    this.map = new Map();
  }

  async match(request) {
    const stored = this.map.get(request.url);
    return stored ? stored.clone() : undefined;
  }

  async put(request, response) {
    this.map.set(request.url, response.clone());
  }

  clear() {
    this.map.clear();
  }
}

// Minimal Workers KV fake: string values plus metadata, like the real thing.
class FakeKv {
  constructor() {
    this.map = new Map();
  }

  async getWithMetadata(key) {
    const entry = this.map.get(key);
    if (!entry) return { value: null, metadata: null };
    return { value: entry.value, metadata: entry.metadata };
  }

  async put(key, value, options = {}) {
    this.map.set(key, { value, metadata: options.metadata ?? null });
  }

  async seed(key, value, fetchedAt) {
    this.map.set(key, { value, metadata: { fetchedAt } });
  }
}

function harness() {
  const cache = new MemoryCache();
  const kv = new FakeKv();
  const store = kvTleStore(kv);
  const calls = [];
  let nowMs = Date.parse('2026-12-10T12:00:00.000Z');

  const api = {
    cache,
    kv,
    store,
    calls,
    behavior: 'ok',
    timeoutMs: 8_000,
    now: () => nowMs,
    advanceSeconds(seconds) { nowMs += seconds * 1000; },
    setNow(iso) { nowMs = Date.parse(iso); },
    // A request arriving at a different colo: cold Cache API, same KV.
    coldColo() { cache.clear(); },
    async fetchImpl(url, init) {
      calls.push(String(url));
      switch (api.behavior) {
        case 'ok':
          return new Response(TLE, { status: 200, headers: { 'Content-Type': 'text/plain' } });
        case 'fail':
          return new Response('nope', { status: 503 });
        case 'forbidden':
          return new Response(CELESTRAK_403, { status: 403 });
        case 'html':
          return new Response('<html>blocked</html>', { status: 200 });
        case 'hang':
          // Never settles on its own; only an abort (timeout) ends it.
          return new Promise((_, reject) => {
            init.signal.addEventListener('abort', () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            });
          });
        default: {
          const exhaustive = api.behavior;
          throw new Error(`unknown behavior ${exhaustive}`);
        }
      }
    },
    async request(group, method = 'GET') {
      const pending = [];
      const response = await handleTleRequest(new Request(`https://starlit.youneek.dev/api/tle?group=${group}`, { method }), {
        cache,
        store,
        fetchImpl: api.fetchImpl,
        now: api.now,
        timeoutMs: api.timeoutMs,
        waitUntil(promise) { pending.push(promise); },
      });
      await Promise.all(pending);
      return response;
    },
  };
  return api;
}

test('whitelist, cache, and stale fallback', async () => {
  const api = harness();

  const missing = await api.request('not-a-group');
  assert.equal(missing.status, 400);
  assert.equal(api.calls.length, 0);

  const denied = await api.request('starlink', 'POST');
  assert.equal(denied.status, 405);

  api.behavior = 'ok';
  const miss = await api.request('gps');
  assert.equal(miss.status, 200);
  assert.equal(miss.headers.get('X-TLE-Cache'), 'MISS');
  assert.equal(miss.headers.get('X-TLE-Stale'), 'false');
  assert.equal(miss.headers.get('X-TLE-Source'), 'upstream');
  assert.equal(miss.headers.get('X-TLE-Fetched-At'), '2026-12-10T12:00:00.000Z');
  assert.match(api.calls[0], /GROUP=gps-ops/);
  assert.match(api.calls[0], /FORMAT=tle/);
  assert.match(await miss.text(), /25544/);

  // The successful fetch must be persisted durably, with its fetch time.
  const stored = await api.store.get('tle:gps');
  assert.equal(stored.value, TLE);
  assert.equal(stored.fetchedAt, '2026-12-10T12:00:00.000Z');

  const hit = await api.request('gps');
  assert.equal(hit.headers.get('X-TLE-Cache'), 'HIT');
  assert.equal(api.calls.length, 1);

  // Past the 2h window the copy is stale; a failing upstream falls back to it.
  api.advanceSeconds(FRESH_SECONDS + 60);
  api.behavior = 'fail';
  const stale = await api.request('gps');
  assert.equal(stale.status, 200);
  assert.equal(stale.headers.get('X-TLE-Cache'), 'STALE');
  assert.equal(stale.headers.get('X-TLE-Stale'), 'true');
  assert.equal(stale.headers.get('X-TLE-Fetched-At'), '2026-12-10T12:00:00.000Z');
  assert.match(await stale.text(), /25544/);

  api.behavior = 'html';
  const bad = await api.request('weather');
  assert.equal(bad.status, 502);
  const payload = await bad.json();
  assert.equal(payload.error, 'Could not load this group');
});

test('every supported group is fetched once', async () => {
  const api = harness();
  api.behavior = 'ok';
  for (const group of ['starlink', 'stations', 'active', 'gps', 'weather', 'science']) {
    const response = await api.request(group);
    assert.equal(response.status, 200, group);
    await response.arrayBuffer();
  }
  assert.equal(api.calls.length, 6);
  assert.match(api.calls.join('\n'), /GROUP=starlink/);
  assert.match(api.calls.join('\n'), /GROUP=stations/);
  assert.match(api.calls.join('\n'), /GROUP=active/);
  assert.match(api.calls.join('\n'), /GROUP=gps-ops/);
  assert.match(api.calls.join('\n'), /GROUP=weather/);
  assert.match(api.calls.join('\n'), /GROUP=science/);
});

test('durable KV copy survives a cold colo and blocks a repeat CelesTrak download', async () => {
  const api = harness();
  api.behavior = 'ok';
  const miss = await api.request('starlink');
  assert.equal(miss.headers.get('X-TLE-Cache'), 'MISS');
  assert.equal(api.calls.length, 1);

  // Same moment, different colo (Cache API is per-colo): the KV copy is
  // fresh, so CelesTrak is not asked again -- this is the request that used
  // to draw the 403 and then 502.
  api.coldColo();
  api.behavior = 'forbidden';
  const hit = await api.request('starlink');
  assert.equal(hit.status, 200);
  assert.equal(hit.headers.get('X-TLE-Cache'), 'HIT');
  assert.equal(hit.headers.get('X-TLE-Source'), 'kv');
  assert.equal(hit.headers.get('X-TLE-Stale'), 'false');
  assert.equal(hit.headers.get('X-TLE-Fetched-At'), '2026-12-10T12:00:00.000Z');
  assert.match(await hit.text(), /25544/);
  assert.equal(api.calls.length, 1);

  // The KV hit also repopulates the colo cache.
  const cached = await api.request('starlink');
  assert.equal(cached.headers.get('X-TLE-Source'), 'cache');
  assert.equal(api.calls.length, 1);
});

test('CelesTrak 403 with only a stale KV copy serves that real copy, marked stale', async () => {
  const api = harness();
  // Seed the durable store directly, as a fetch from hours ago would have.
  await api.kv.seed('tle:starlink', TLE, '2026-12-10T06:00:00.000Z');
  api.behavior = 'forbidden';

  const stale = await api.request('starlink');
  assert.equal(stale.status, 200);
  assert.equal(stale.headers.get('X-TLE-Cache'), 'STALE');
  assert.equal(stale.headers.get('X-TLE-Stale'), 'true');
  assert.equal(stale.headers.get('X-TLE-Source'), 'kv');
  assert.equal(stale.headers.get('X-TLE-Fetched-At'), '2026-12-10T06:00:00.000Z');
  assert.equal(stale.headers.get('X-TLE-Age-Seconds'), String(6 * 60 * 60));
  assert.match(await stale.text(), /25544/);
  assert.equal(api.calls.length, 1);
});

test('no copy at all plus a CelesTrak refusal is an honest 502, never fake data', async () => {
  const api = harness();
  api.behavior = 'forbidden';
  const response = await api.request('starlink');
  assert.equal(response.status, 502);
  const payload = await response.json();
  assert.equal(payload.error, 'Could not load this group');
  assert.equal(response.headers.get('Retry-After'), String(FAILURE_COOLDOWN_SECONDS));
});

test('a group fetched successfully is not re-fetched inside the 2h window, and is after it', async () => {
  const api = harness();
  api.behavior = 'ok';
  await api.request('starlink');
  assert.equal(api.calls.length, 1);

  api.coldColo();
  api.advanceSeconds(FRESH_SECONDS - 60);
  const stillFresh = await api.request('starlink');
  assert.equal(stillFresh.headers.get('X-TLE-Cache'), 'HIT');
  assert.equal(api.calls.length, 1);

  api.coldColo();
  api.advanceSeconds(120);
  const refreshed = await api.request('starlink');
  assert.equal(refreshed.headers.get('X-TLE-Cache'), 'MISS');
  assert.equal(refreshed.headers.get('X-TLE-Fetched-At'), '2026-12-10T14:01:00.000Z');
  assert.equal(api.calls.length, 2);
});

test('failed attempts back off instead of hammering CelesTrak', async () => {
  const api = harness();
  api.behavior = 'ok';
  await api.request('gps');
  assert.equal(api.calls.length, 1);

  api.advanceSeconds(FRESH_SECONDS + 60);
  api.behavior = 'fail';
  const stale = await api.request('gps');
  assert.equal(stale.headers.get('X-TLE-Cache'), 'STALE');
  assert.equal(api.calls.length, 2);

  // Immediately again: still stale-served, but CelesTrak is not re-asked.
  const backedOff = await api.request('gps');
  assert.equal(backedOff.headers.get('X-TLE-Cache'), 'STALE');
  assert.match(await backedOff.text(), /25544/);
  assert.equal(api.calls.length, 2);

  // After the cooldown the upstream is tried again and can recover.
  api.advanceSeconds(FAILURE_COOLDOWN_SECONDS + 1);
  api.behavior = 'ok';
  const recovered = await api.request('gps');
  assert.equal(recovered.headers.get('X-TLE-Cache'), 'MISS');
  assert.equal(api.calls.length, 3);
});

test('upstream timeouts are bounded and fall back to the stale copy', async () => {
  const api = harness();
  await api.kv.seed('tle:starlink', TLE, '2026-12-10T06:00:00.000Z');
  api.behavior = 'hang';
  api.timeoutMs = 25;

  const started = Date.now();
  const stale = await api.request('starlink');
  const elapsed = Date.now() - started;
  assert.equal(stale.status, 200);
  assert.equal(stale.headers.get('X-TLE-Cache'), 'STALE');
  assert.equal(stale.headers.get('X-TLE-Stale'), 'true');
  assert.match(await stale.text(), /25544/);
  assert.ok(elapsed < 5_000, `timeout path took ${elapsed}ms`);
  assert.equal(api.calls.length, 1);
});

test('upstream timeout with no copy is a fast honest 502, not a ~19s hang', async () => {
  const api = harness();
  api.behavior = 'hang';
  api.timeoutMs = 25;

  const started = Date.now();
  const response = await api.request('starlink');
  const elapsed = Date.now() - started;
  assert.equal(response.status, 502);
  assert.ok(elapsed < 5_000, `timeout path took ${elapsed}ms`);
  assert.equal(api.calls.length, 1);
});

test('kvTleStore round-trips raw TLE text with its fetch time in metadata', async () => {
  const kv = new FakeKv();
  const store = kvTleStore(kv);
  assert.equal(await store.get('tle:starlink'), null);
  await store.put('tle:starlink', TLE, '2026-12-10T12:00:00.000Z');
  const entry = await store.get('tle:starlink');
  assert.equal(entry.value, TLE);
  assert.equal(entry.fetchedAt, '2026-12-10T12:00:00.000Z');
  // Stored value stays raw TLE (inspectable via `wrangler kv key get`).
  assert.equal(kv.map.get('tle:starlink').value, TLE);
});

test('a broken durable store degrades to upstream/cache behaviour instead of failing', async () => {
  const api = harness();
  api.store = {
    async get() { throw new Error('kv unavailable'); },
    async put() { throw new Error('kv unavailable'); },
  };
  api.behavior = 'ok';
  const pending = [];
  const response = await handleTleRequest(new Request('https://starlit.youneek.dev/api/tle?group=gps'), {
    cache: api.cache,
    store: api.store,
    fetchImpl: api.fetchImpl,
    now: api.now,
    waitUntil(promise) { pending.push(promise); },
  });
  await Promise.all(pending);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-TLE-Cache'), 'MISS');
  assert.match(await response.text(), /25544/);
});
