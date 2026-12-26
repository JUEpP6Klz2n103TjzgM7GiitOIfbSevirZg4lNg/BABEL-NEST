import { jsonResponse } from './http.js';
import { SyncRoom } from './sync-room.js';
import { handleShortener, isShortenerPath } from './shortener.js';

export { SyncRoom };

const ROOM_PATH_RE = /^\/api\/sync\/([A-Za-z0-9_-]{16,64})(?:\/(push|pull|invite|enroll))?$/;

async function routeApi(request, env) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return jsonResponse({ error: 'forbidden' }, 403);
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return jsonResponse({ error: 'forbidden' }, 403);
  }
  if (ROOM_PATH_RE.test(url.pathname)) {
    if (!env.SYNC) return jsonResponse({ error: 'sync_not_configured' }, 503);
    const groupId = url.pathname.split('/')[3] ?? '';
    const stub = env.SYNC.get(env.SYNC.idFromName(groupId));
    return stub.fetch(request);
  }
  return jsonResponse({ error: 'not_found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (isShortenerPath(url.pathname)) {
      return handleShortener(request, env);
    }
    if (url.pathname.startsWith('/api/')) {
      try {
        return await routeApi(request, env);
      } catch (error) {
        console.error('[api] unhandled error', error);
        return jsonResponse({ error: 'internal_error' }, 500);
      }
    }
    if (!env.ASSETS) return new Response('Not found', { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
