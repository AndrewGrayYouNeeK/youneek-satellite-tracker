import { celestrakGroupUrl } from '../src/lib/celestrak-groups.js';

// CelesTrak GP data updates roughly once every 2 hours and refuses repeat
// downloads of the same group inside that window (HTTP 403: "GP data has not
// updated since your last successful download"). So 2h is both our freshness
// window and our minimum re-fetch interval after a successful download.
export const FRESH_SECONDS = 2 * 60 * 60;
// After a failed upstream attempt, wait this long before trying CelesTrak
// again for the same group. Stale copies (or an honest 502) are served in
// the meantime, so a request burst never turns into an upstream burst.
export const FAILURE_COOLDOWN_SECONDS = 15 * 60;
// CelesTrak sometimes stalls; the old code waited ~19s for a hung fetch.
// Bound the whole upstream exchange (headers + body) well below that.
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 8_000;
const STORE_SECONDS = 24 * 60 * 60;
const MAX_BYTES = 20 * 1024 * 1024;
const USER_AGENT = 'YouNeeKSatelliteTracker/1.0 (+https://starlit.youneek.dev)';

const tleStoreKey = (groupKey) => `tle:${groupKey}`;
const tleAttemptKey = (groupKey) => `tle-attempt:${groupKey}`;

function jsonError(status, error, extraHeaders = {}) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function looksLikeTle(text) {
  if (!text || text.length > MAX_BYTES) return false;
  let sawLine1 = false;
  let sawLine2 = false;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('1 ')) sawLine1 = true;
    else if (trimmed.startsWith('2 ')) sawLine2 = true;
    if (sawLine1 && sawLine2) return true;
  }
  return false;
}

function parseTimeMs(value) {
  const ms = Date.parse(value || '');
  return Number.isNaN(ms) ? null : ms;
}

function ageSeconds(fetchedAtMs, nowMs) {
  if (fetchedAtMs == null) return Infinity;
  return Math.max(0, (nowMs - fetchedAtMs) / 1000);
}

// Durable last-good store backed by a Workers KV namespace.
//
// Why KV and not the Cache API or R2:
// - The Cache API (caches.default) is per-colo and evictable: a copy stored
//   by one datacenter is invisible to the next, which is exactly how a group
//   could be served fine in one colo and 502 in another when CelesTrak
//   refused the repeat download. It is a hot cache here, never the fallback
//   of record.
// - KV is globally replicated durable storage, so a payload fetched once is
//   readable from every colo (eventual consistency of ~a minute is fine for
//   data that changes every 2 hours). Reads are cheap, writes are rare
//   (<= 1 per group per 2h), and the 25 MiB value limit comfortably fits the
//   largest TLE groups (a few MiB). R2 would also be durable, but adds
//   object-store plumbing for no benefit at this size and access pattern.
//
// Values are the raw TLE text; the fetch time travels in KV metadata so the
// two can never disagree. The returned store speaks { value, fetchedAt } so
// tests (and the dev server) can substitute any compatible implementation.
export function kvTleStore(kv) {
  if (!kv) return null;
  return {
    async get(key) {
      if (typeof kv.getWithMetadata === 'function') {
        const { value, metadata } = await kv.getWithMetadata(key, { type: 'text' });
        if (value == null) return null;
        return { value, fetchedAt: metadata?.fetchedAt ?? null };
      }
      const value = await kv.get(key, { type: 'text' });
      if (value == null) return null;
      return { value, fetchedAt: null };
    },
    async put(key, value, fetchedAt) {
      await kv.put(key, value, { metadata: { fetchedAt: fetchedAt ?? null } });
    },
  };
}

// In-memory store with the same shape, for the Vite dev server and tests.
export function createMemoryTleStore() {
  const map = new Map();
  return {
    async get(key) {
      const entry = map.get(key);
      return entry ? { ...entry } : null;
    },
    async put(key, value, fetchedAt) {
      map.set(key, { value, fetchedAt: fetchedAt ?? null });
    },
  };
}

function tleResponse(text, { groupKey, cacheStatus, source, stale, fetchedAtMs, maxAge, nowMs }) {
  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': `public, max-age=${maxAge}`,
    'X-TLE-Cache': cacheStatus,
    'X-TLE-Stale': stale ? 'true' : 'false',
    'X-TLE-Source': source,
    'X-TLE-Group': groupKey,
  };
  if (fetchedAtMs != null) {
    headers['X-TLE-Fetched-At'] = new Date(fetchedAtMs).toISOString();
    headers['X-TLE-Age-Seconds'] = String(Math.floor(ageSeconds(fetchedAtMs, nowMs)));
  }
  return new Response(text, { status: 200, headers });
}

async function fetchUpstreamText(fetchFn, upstreamUrl, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const err = new Error(`CelesTrak timed out after ${timeoutMs}ms`);
      err.name = 'TimeoutError';
      reject(err);
    }, timeoutMs);
  });
  const work = (async () => {
    const init = {
      headers: {
        Accept: 'text/plain',
        'User-Agent': USER_AGENT,
      },
      signal: controller.signal,
    };
    // Skip the fetch cache so our own stores are the only copies. `cf` is a
    // Workers extension and is not passed to Node's fetch (dev server, tests).
    if (typeof caches !== 'undefined') init.cf = { cacheTtl: 0 };
    const upstream = await fetchFn(upstreamUrl, init);
    if (!upstream.ok) {
      const err = new Error(`CelesTrak responded ${upstream.status}`);
      err.status = upstream.status;
      throw err;
    }
    const declared = Number(upstream.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BYTES) {
      throw new Error('CelesTrak payload is too large');
    }
    const text = await upstream.text();
    if (!looksLikeTle(text)) {
      throw new Error('CelesTrak returned an unexpected payload');
    }
    return text;
  })();
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function handleTleRequest(request, deps = {}) {
  const {
    cache = null,
    store = null,
    waitUntil = () => {},
    fetchImpl = null,
    now = () => Date.now(),
    timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  } = deps;
  const fetchFn = fetchImpl ?? ((...args) => globalThis.fetch(...args));

  if (request.method !== 'GET') {
    return jsonError(405, 'Method not allowed');
  }

  const url = new URL(request.url);
  const groupKey = url.searchParams.get('group');
  const upstreamUrl = celestrakGroupUrl(groupKey);
  if (!upstreamUrl) {
    return jsonError(400, 'Unknown satellite group');
  }

  const nowMs = now();
  const cacheKey = cache
    ? new Request(new URL(`/api/tle?group=${groupKey}`, url.origin), { method: 'GET' })
    : null;

  const putCache = (text, fetchedAtMs) => {
    if (!cache || !cacheKey) return;
    const stored = new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': `public, max-age=${STORE_SECONDS}`,
        'X-Cached-At': new Date(fetchedAtMs).toISOString(),
        'X-TLE-Group': groupKey,
      },
    });
    waitUntil(Promise.resolve(cache.put(cacheKey, stored)).catch((err) => {
      console.error(JSON.stringify({
        event: 'tle_cache_put_failed',
        group: groupKey,
        message: err instanceof Error ? err.message : String(err),
      }));
    }));
  };

  // 1. Hot per-colo Cache API copy, if still inside the 2h freshness window.
  let cachedCopy = null;
  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const fetchedAtMs = parseTimeMs(cached.headers.get('X-Cached-At'))
          ?? (Number.isFinite(Number(cached.headers.get('Age')))
            ? nowMs - Number(cached.headers.get('Age')) * 1000
            : nowMs);
        cachedCopy = { text: await cached.text(), fetchedAtMs };
        if (ageSeconds(fetchedAtMs, nowMs) < FRESH_SECONDS) {
          return tleResponse(cachedCopy.text, {
            groupKey, cacheStatus: 'HIT', source: 'cache', stale: false,
            fetchedAtMs, maxAge: Math.max(0, Math.floor(FRESH_SECONDS - ageSeconds(fetchedAtMs, nowMs))), nowMs,
          });
        }
      }
    } catch (err) {
      console.error(JSON.stringify({
        event: 'tle_cache_read_failed',
        group: groupKey,
        message: err instanceof Error ? err.message : String(err),
      }));
    }
  }

  // 2. Durable KV copy. Fresh KV data is served without touching CelesTrak,
  //    which is what stops every colo from re-downloading (and being refused)
  //    inside the 2h window.
  let storedCopy = null;
  let lastAttemptMs = null;
  if (store) {
    try {
      const stored = await store.get(tleStoreKey(groupKey));
      if (stored?.value && looksLikeTle(stored.value)) {
        storedCopy = { text: stored.value, fetchedAtMs: parseTimeMs(stored.fetchedAt) };
      }
    } catch (err) {
      console.error(JSON.stringify({
        event: 'tle_store_read_failed',
        group: groupKey,
        message: err instanceof Error ? err.message : String(err),
      }));
    }
    try {
      const attempt = await store.get(tleAttemptKey(groupKey));
      lastAttemptMs = parseTimeMs(attempt?.value);
    } catch {
      lastAttemptMs = null;
    }
  }

  if (storedCopy && ageSeconds(storedCopy.fetchedAtMs, nowMs) < FRESH_SECONDS) {
    putCache(storedCopy.text, storedCopy.fetchedAtMs ?? nowMs);
    return tleResponse(storedCopy.text, {
      groupKey, cacheStatus: 'HIT', source: 'kv', stale: false,
      fetchedAtMs: storedCopy.fetchedAtMs,
      maxAge: Math.max(0, Math.floor(FRESH_SECONDS - ageSeconds(storedCopy.fetchedAtMs, nowMs))),
      nowMs,
    });
  }

  // Best fallback copy available (newest of cache / KV), served stale if the
  // upstream refuses or fails.
  const fallback = [cachedCopy, storedCopy]
    .filter(Boolean)
    .sort((a, b) => (b.fetchedAtMs ?? 0) - (a.fetchedAtMs ?? 0))[0] ?? null;
  const serveStale = () => tleResponse(fallback.text, {
    groupKey, cacheStatus: 'STALE', source: storedCopy === fallback ? 'kv' : 'cache', stale: true,
    fetchedAtMs: fallback.fetchedAtMs, maxAge: 60, nowMs: now(),
  });

  // 3. Anti-hammering cooldown: a recent failed attempt means don't ask
  //    CelesTrak again yet, even though the stored copy is past 2h.
  if (lastAttemptMs != null && ageSeconds(lastAttemptMs, nowMs) < FAILURE_COOLDOWN_SECONDS) {
    if (fallback) return serveStale();
    const retryAfter = Math.max(1, Math.ceil(FAILURE_COOLDOWN_SECONDS - ageSeconds(lastAttemptMs, nowMs)));
    return jsonError(502, 'Could not load this group', { 'Retry-After': String(retryAfter) });
  }

  // 4. Fetch upstream, recording the attempt first so concurrent and
  //    follow-up requests across colos back off instead of piling on.
  if (store) {
    try {
      const attemptedAt = new Date(now()).toISOString();
      await store.put(tleAttemptKey(groupKey), attemptedAt, attemptedAt);
    } catch (err) {
      console.error(JSON.stringify({
        event: 'tle_attempt_put_failed',
        group: groupKey,
        message: err instanceof Error ? err.message : String(err),
      }));
    }
  }

  try {
    const text = await fetchUpstreamText(fetchFn, upstreamUrl, timeoutMs);
    const fetchedAtMs = now();
    if (store) {
      // Awaited, not waitUntil: the durable copy must exist before we tell
      // anyone this fetch succeeded, or the next colo could be refused by
      // CelesTrak with nothing to fall back on. A KV failure must not fail
      // the request itself -- the fresh payload is still real and servable.
      try {
        await store.put(tleStoreKey(groupKey), text, new Date(fetchedAtMs).toISOString());
      } catch (err) {
        console.error(JSON.stringify({
          event: 'tle_store_put_failed',
          group: groupKey,
          message: err instanceof Error ? err.message : String(err),
        }));
      }
    }
    putCache(text, fetchedAtMs);
    return tleResponse(text, {
      groupKey, cacheStatus: 'MISS', source: 'upstream', stale: false,
      fetchedAtMs, maxAge: FRESH_SECONDS, nowMs: fetchedAtMs,
    });
  } catch (err) {
    console.error(JSON.stringify({
      event: 'tle_upstream_error',
      group: groupKey,
      message: err instanceof Error ? err.message : String(err),
    }));
    if (fallback) return serveStale();
    return jsonError(502, 'Could not load this group', { 'Retry-After': String(FAILURE_COOLDOWN_SECONDS) });
  }
}
