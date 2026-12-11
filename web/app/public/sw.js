// Lynx offline app-shell cache: Network-first with Cache fallback for same-origin
// static assets and SPA navigation, so Vite HMR stays untouched while online and
// the full UI + fonts + icons load cleanly when offline.
const CACHE_NAME = 'lynx-app-shell-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never cache Vite HMR polling / websocket / timestamped hot updates.
  if (url.pathname.startsWith('/@') || url.searchParams.has('t') || url.pathname.includes('__vite')) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && (res.type === 'basic' || res.type === 'default')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
        if (cached) return cached;
        if (req.mode === 'navigate') {
          const root = await caches.match('/');
          if (root) return root;
        }
        throw new Error('Offline and not in cache');
      }),
  );
});
