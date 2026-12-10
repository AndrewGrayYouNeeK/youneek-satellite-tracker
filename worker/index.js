import { handleFeedRequest } from './feeds.js';
import { handleTleRequest, kvTleStore } from './tle.js';

let warnedMissingKv = false;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!env.TLE_KV && !warnedMissingKv) {
      warnedMissingKv = true;
      console.error(JSON.stringify({
        event: 'tle_kv_binding_missing',
        message: 'TLE_KV KV binding is not configured; TLE fallback is Cache-API-only and not durable across colos. Create the namespace and set its id in wrangler.jsonc.',
      }));
    }
    const deps = {
      cache: caches.default,
      store: env.TLE_KV ? kvTleStore(env.TLE_KV) : null,
      waitUntil(promise) {
        ctx.waitUntil(promise);
      },
    };
    if (url.pathname === '/api/tle') {
      return handleTleRequest(request, deps);
    }
    if (url.pathname.startsWith('/api/')) {
      return handleFeedRequest(request, deps);
    }
    return env.ASSETS.fetch(request);
  },
};
