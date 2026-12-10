import { handleFeedRequest } from './feeds.js';
import { handleTleRequest } from './tle.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const deps = {
      cache: caches.default,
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
