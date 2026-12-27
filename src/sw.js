/* Minimal custom service worker (replaces the Workbox runtime to stay within the bundle budget). */
const PRECACHE = self.__WB_MANIFEST;
const CACHE_NAME = 'neonmark-precache-v2';
const PRECACHE_URLS = Array.from(
  new Set(
    PRECACHE.map((entry) =>
      entry.url === 'index.html' ? self.registration.scope : new URL(entry.url, self.registration.scope).href,
    ),
  ),
);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('neonmark-precache-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => caches.open(CACHE_NAME))
      // Old hashed JS/Wasm/CSS bundles accumulate in the shared cache across
      // deploys; keep only the URLs in the current precache manifest.
      .then(async (cache) => {
        const keep = new Set(PRECACHE_URLS);
        const keys = await cache.keys();
        await Promise.all(keys.filter((request) => !keep.has(request.url)).map((request) => cache.delete(request)));
      })
      .then(() => self.clients.claim()),
  );
});

async function shareTarget(request) {
  try {
    const form = await request.formData();
    const params = new URLSearchParams();
    for (const key of ['title', 'url', 'text']) {
      const value = form.get(key);
      if (typeof value === 'string' && value) params.set(key, value.slice(0, 2048));
    }
    const target = new URL(self.registration.scope);
    target.hash = `add?${params.toString()}`;
    return Response.redirect(target.href, 303);
  } catch {
    return Response.redirect(self.registration.scope, 303);
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin === self.location.origin && url.pathname === '/share-target') {
    if (request.method === 'POST') event.respondWith(shareTarget(request));
    return;
  }
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match(self.registration.scope)),
    );
    return;
  }

  // Only the precached app shell is handled; unknown requests go straight to the network.
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request)),
  );
});
